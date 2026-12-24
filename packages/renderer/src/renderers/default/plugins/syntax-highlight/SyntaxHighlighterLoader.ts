/** One block being highlighted a line at a time, so its caller can stop between lines. */
export interface BlockHighlighter {
    /** Whether every line has been tokenized. */
    readonly done: boolean;
    /**
     * Tokenizes the next line (with any empty lines after it), spending about `timeLimitMs` on
     * it at most: the rest of a line that takes longer stays untokenized. Returns the line's
     * length in UTF-16 code units (0 once done). Throws on failure, HighlightStoppedError when the
     * line had to be stopped from outside.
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
    /**
     * Whether a line in `lang` was tokenized before, so the nested rules of its grammar a block
     * reaches are compiled: a block that runs out of time then is slow in itself. True when absent.
     */
    isWarm?(lang: string): boolean;
}

/** A CodeHighlighter whose grammars are loaded a language at a time. */
export interface GrammarLoadingHighlighter extends CodeHighlighter {
    /**
     * Loads the grammar of `lang` (a Shiki name) and the grammars it embeds, and compiles its
     * top-level rules. Rejects on failure (a language with no grammar, a chunk that fails to load).
     */
    loadLanguage(lang: string): Promise<void>;
}

/** Highlights blocks of source code away from the caller's thread. */
export interface AsyncCodeHighlighter {
    /**
     * Highlights `code` in `lang` (a Shiki name) within about `timeLimitMs`. Resolves to the
     * block's highlighted HTML, sanitized (see finishHighlightedBlock); null when the block stays
     * plain whatever the time (it failed, its HTML is too large, or it was stopped after it
     * outran its time inside a single regex search); undefined when its time ran out first.
     */
    highlight(code: string, lang: string, timeLimitMs: number): Promise<string | null | undefined>;
}

/** Marks a HighlightStoppedError of any copy of this module (see REGISTRY_KEY). */
const HIGHLIGHT_STOPPED: unique symbol = Symbol.for('@hive/renderer/highlight-stopped');

/**
 * Thrown when highlighting outran its time inside a single regex search, which nothing in its
 * own thread can interrupt, and was stopped by ending the thread: the block stays plain. Tell it
 * with isHighlightStoppedError, not instanceof: the highlighter that throws it may come from
 * another copy of this module.
 */
export class HighlightStoppedError extends Error {
    public readonly [HIGHLIGHT_STOPPED] = true;

    /**
     * @param cold - whether the thread had not highlighted a block in `lang` before: its grammar's
     * nested rules, which are compiled by the searches that first need them, were still compiling,
     * so an ordinary block may have outrun its time
     */
    public constructor(
        lang: string,
        public readonly cold = false
    ) {
        super(`highlighting ${lang} outran its time and was stopped`);
        this.name = 'HighlightStoppedError';
    }
}

/** Whether `err` is a HighlightStoppedError, thrown by any copy of this module. */
export function isHighlightStoppedError(err: unknown): err is HighlightStoppedError {
    return err instanceof Error && HIGHLIGHT_STOPPED in err && err[HIGHLIGHT_STOPPED] === true;
}

interface HighlighterRegistry {
    highlighter?: CodeHighlighter;
}

/*
 * Kept on globalThis, not in module scope: on the server Next.js bundles instrumentation (which
 * loads the highlighter at startup) and the routes (which render) as separate module graphs, each
 * with its own copy of this module.
 */
const REGISTRY_KEY = Symbol.for('@hive/renderer/syntax-highlighter');

function getRegistry(): HighlighterRegistry {
    const globalScope = globalThis as typeof globalThis & {[REGISTRY_KEY]?: HighlighterRegistry};
    globalScope[REGISTRY_KEY] ??= {};
    return globalScope[REGISTRY_KEY];
}

/**
 * The highlighter SyntaxHighlightPlugin highlights with in the caller's thread, or undefined while
 * none is set (always in a browser, which highlights only with an AsyncCodeHighlighter).
 */
export function getSyntaxHighlighter(): CodeHighlighter | undefined {
    return getRegistry().highlighter;
}

/** Makes `highlighter` the one getSyntaxHighlighter returns. */
export function setSyntaxHighlighter(highlighter: CodeHighlighter): void {
    getRegistry().highlighter = highlighter;
}
