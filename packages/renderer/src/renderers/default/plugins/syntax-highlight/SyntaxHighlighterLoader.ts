import {Log} from '../../../../Log';
import {HIGHLIGHT_LANGUAGES} from './SyntaxHighlightLanguages';

/** One block being highlighted a line at a time, so its caller can stop between lines. */
export interface BlockHighlighter {
    /** Whether every line has been tokenized. */
    readonly done: boolean;
    /**
     * Tokenizes the next line (with any empty lines after it), spending about `timeLimitMs` on
     * it at most: the rest of a line that takes longer stays untokenized. Throws on failure.
     */
    tokenizeNextLine(timeLimitMs: number): void;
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
    const {highlighter} = getRegistry();
    if (!highlighter?.hasLanguage(lang)) return;
    const deadline = performance.now() + timeLimitMs;
    try {
        for (const source of sources) {
            const block = highlighter.highlightBlock(source, lang);
            while (!block.done) {
                const millisecondsLeft = deadline - performance.now();
                if (millisecondsLeft <= 0) return;
                block.tokenizeNextLine(millisecondsLeft);
            }
        }
    } catch (err) {
        Log.log().warn({err, lang}, 'syntax-highlight-plugin: warming up a grammar failed');
    }
}
