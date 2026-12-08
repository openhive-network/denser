import {Log} from '../../../../Log';
import {HIGHLIGHT_LANGUAGES} from './SyntaxHighlightLanguages';

/** One block being highlighted a line at a time, so its caller can stop between lines. */
export interface BlockHighlighter {
    /** Whether every line has been tokenized. */
    readonly done: boolean;
    /**
     * Tokenizes the next line (with any empty lines after it), spending about `timeLimitMs` on
     * it at most: the rest of a line that takes longer stays untokenized. Returns the line's
     * length in UTF-16 code units (0 once done). Throws on failure.
     */
    tokenizeNextLine(timeLimitMs: number): number;
    /** Shiki's `<pre class="shiki …">` HTML of the block, its untokenized lines as plain text. */
    toHtml(): string;
}

/** Highlights blocks of source code. */
export interface CodeHighlighter {
    /** Whether the grammar of `lang` (a Shiki name) is loaded: a block in another language stays plain. */
    hasLanguage(lang: string): boolean;
    /** Starts highlighting `code` in `lang`. Throws on failure (a language that is not loaded). */
    highlightBlock(code: string, lang: string): BlockHighlighter;
}

/** A CodeHighlighter whose grammars are loaded a language at a time. */
export interface GrammarLoadingHighlighter extends CodeHighlighter {
    /**
     * Loads the grammar of `lang` (a Shiki name) and the grammars it embeds. Rejects on failure
     * (a language with no grammar, a chunk that fails to load).
     */
    loadLanguage(lang: string): Promise<void>;
    /**
     * Steps that each compile one regex of the top-level rules of `lang`'s grammar (a Shiki name;
     * none when it is not loaded). A cold grammar's first line otherwise compiles them all within a
     * single regex search, which no line time limit can interrupt: over 100 ms on a phone for
     * JavaScript. A step is cheap once its regex is compiled.
     */
    topLevelCompileSteps(lang: string): ReadonlyArray<() => void>;
}

interface HighlighterRegistry {
    highlighter?: GrammarLoadingHighlighter;
    loading?: Promise<boolean>;
    loadingLanguages: Map<string, Promise<boolean>>;
}

/*
 * Kept on globalThis, not in module scope: on the server Next.js bundles instrumentation (which
 * loads the highlighter at startup) and the routes (which render) as separate module graphs, each
 * with its own copy of this module.
 */
const REGISTRY_KEY = Symbol.for('@hive/renderer/syntax-highlighter');

function getRegistry(): HighlighterRegistry {
    const globalScope = globalThis as typeof globalThis & {[REGISTRY_KEY]?: HighlighterRegistry};
    globalScope[REGISTRY_KEY] ??= {loadingLanguages: new Map()};
    return globalScope[REGISTRY_KEY];
}

/** The loaded highlighter, or undefined until loadSyntaxHighlighter has loaded Shiki. */
export function getSyntaxHighlighter(): CodeHighlighter | undefined {
    return getRegistry().highlighter;
}

function loadShiki(registry: HighlighterRegistry): Promise<boolean> {
    if (registry.highlighter) return Promise.resolve(true);
    registry.loading ??= import('./ShikiHighlighter')
        .then(({createShikiHighlighter}) => {
            registry.highlighter = createShikiHighlighter();
            return true;
        })
        .catch((err: unknown) => {
            Log.log().warn({err}, 'syntax-highlight-plugin: loading Shiki failed, code blocks stay plain');
            registry.loading = undefined;
            return false;
        });
    return registry.loading;
}

function loadLanguage(registry: HighlighterRegistry, highlighter: GrammarLoadingHighlighter, lang: string): Promise<boolean> {
    if (highlighter.hasLanguage(lang)) return Promise.resolve(true);
    const {loadingLanguages} = registry;
    let loading = loadingLanguages.get(lang);
    if (!loading) {
        loading = highlighter.loadLanguage(lang).then(
            () => true,
            (err: unknown) => {
                Log.log().warn({err, lang}, 'syntax-highlight-plugin: loading a grammar failed, its code blocks stay plain');
                loadingLanguages.delete(lang);
                return false;
            }
        );
        loadingLanguages.set(lang, loading);
    }
    return loading;
}

/**
 * Loads Shiki (a separate chunk in a bundle) and makes it the highlighter SyntaxHighlightPlugin
 * uses, then loads the grammars of `langs` (Shiki names, every grammar by default), each a chunk
 * of its own. A block whose grammar is not loaded stays plain. Resolves true once Shiki and every
 * grammar of `langs` are ready, false when one failed to load (logged; a later call retries it).
 * Concurrent and repeated calls share one load of each.
 */
export async function loadSyntaxHighlighter(langs: Iterable<string> = Object.values(HIGHLIGHT_LANGUAGES)): Promise<boolean> {
    const registry = getRegistry();
    if (!(await loadShiki(registry))) return false;
    const {highlighter} = registry;
    if (!highlighter) return false;
    const loaded = await Promise.all([...new Set(langs)].map((lang) => loadLanguage(registry, highlighter, lang)));
    return loaded.every(Boolean);
}

const WARM_UP_SAMPLE = 'x = 1\n';

/**
 * Compiles the grammars of `langs` (Shiki names, every grammar by default) that are loaded (no-op
 * for the rest). A grammar is otherwise compiled by its first block, which for C++ costs about
 * 200 ms of CPU (V8 compiling its regexes), all of it inside one line.
 */
export function warmUpSyntaxHighlighter(langs: Iterable<string> = Object.values(HIGHLIGHT_LANGUAGES)): void {
    for (const lang of new Set(langs)) warmUpGrammar(lang, [WARM_UP_SAMPLE], Infinity);
}

/**
 * Tokenizes `sources` in `lang` (a Shiki name) one after the other, discarding the result, for
 * about `timeLimitMs` in total: no-op when the grammar is not loaded. V8 compiles a grammar's
 * regexes as they are first used, which one short sample reaches only a few of: warmed up on the
 * code it will highlight, the grammar highlights that code afterwards in a fraction of the time.
 * A source that fails to tokenize ends the warm-up (logged).
 */
export function warmUpGrammar(lang: string, sources: Iterable<string>, timeLimitMs: number): void {
    startGrammarWarmUp(lang, sources, Infinity).runSlice(timeLimitMs);
}

/** A grammar's warm-up on code, run a slice at a time (see startGrammarWarmUp). */
export interface GrammarWarmUp {
    /**
     * Tokenizes lines for about `timeLimitMs`, overrunning it by no more than one line's regex
     * work that cannot be interrupted. Returns true once the warm-up is over.
     */
    runSlice(timeLimitMs: number): boolean;
}

/** A line this long or longer, in UTF-16 code units, tells how warm the grammar is by its time. */
const MIN_MEASURED_LINE_LENGTH = 16;

/** A measured line that took no more than this, in milliseconds, found the grammar warm. */
const WARM_LINE_MILLISECONDS = 2;

/**
 * This many measured lines in a row found the grammar warm: the warm-up is over. A cold construct
 * can still come after a few warm lines, so a few are not enough to tell.
 */
const WARM_LINES_TO_FINISH = 10;

/**
 * Starts warming `lang` (a Shiki name) up on `sources`, like warmUpGrammar but a slice at a time,
 * for a caller to run each slice in a task of its own. It first compiles the grammar's top-level
 * rules a regex at a time (see GrammarLoadingHighlighter.topLevelCompileSteps), then tokenizes
 * the sources. A cold grammar's first lines compile the nested rules' regexes they reach, tens of
 * milliseconds a line: each line is stopped after about
 * `lineTimeLimitMs`, its rest left untokenized, so that a slice stays short. Over once the
 * sources are tokenized, or once WARM_LINES_TO_FINISH lines of some length in a row each took
 * WARM_LINE_MILLISECONDS at most; at once when the grammar is not loaded, and when a source
 * fails to tokenize (logged).
 */
export function startGrammarWarmUp(lang: string, sources: Iterable<string>, lineTimeLimitMs: number): GrammarWarmUp {
    const {highlighter} = getRegistry();
    if (!highlighter?.hasLanguage(lang)) return {runSlice: () => true};
    const compileSteps = highlighter.topLevelCompileSteps(lang);
    let compiled = 0;
    const remaining = sources[Symbol.iterator]();
    let block: BlockHighlighter | undefined;
    let warmLines = 0;
    let over = false;

    const nextBlock = (): BlockHighlighter | undefined => {
        while (!block || block.done) {
            const source = remaining.next();
            if (source.done) return undefined;
            block = highlighter.highlightBlock(source.value, lang);
        }
        return block;
    };

    const tokenizeLine = (current: BlockHighlighter, timeLimitMs: number): void => {
        const startedAt = performance.now();
        const length = current.tokenizeNextLine(Math.min(lineTimeLimitMs, timeLimitMs));
        if (length < MIN_MEASURED_LINE_LENGTH) return;
        warmLines = performance.now() - startedAt <= WARM_LINE_MILLISECONDS ? warmLines + 1 : 0;
    };

    return {
        runSlice: (timeLimitMs) => {
            const deadline = performance.now() + timeLimitMs;
            try {
                for (; compiled < compileSteps.length; compiled++) {
                    if (performance.now() >= deadline) return false;
                    compileSteps[compiled]();
                }
                while (!over) {
                    const current = nextBlock();
                    if (!current || warmLines >= WARM_LINES_TO_FINISH) over = true;
                    else {
                        const millisecondsLeft = deadline - performance.now();
                        if (millisecondsLeft <= 0) return false;
                        tokenizeLine(current, millisecondsLeft);
                    }
                }
            } catch (err) {
                Log.log().warn({err, lang}, 'syntax-highlight-plugin: warming up a grammar failed');
                over = true;
            }
            return true;
        }
    };
}
