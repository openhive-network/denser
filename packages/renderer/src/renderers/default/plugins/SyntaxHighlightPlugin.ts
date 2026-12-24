import sanitize from 'sanitize-html';
import {Log} from '../../../Log';
import type {RendererPlugin} from './RendererPlugin';
import {type Clock, HighlightBudget} from './syntax-highlight/HighlightBudget';
import {HighlightCache} from './syntax-highlight/HighlightCache';
import {type AsyncCodeHighlighter, type CodeHighlighter, getSyntaxHighlighter, isHighlightStoppedError} from './syntax-highlight/SyntaxHighlighterLoader';
import {resolveHighlightLanguage} from './syntax-highlight/SyntaxHighlightLanguages';

/** A block whose decoded source is larger than this many UTF-8 bytes stays plain. */
const MAX_HIGHLIGHTED_BLOCK_UTF8_BYTES = 16 * 1024;

/**
 * The time a line may take, at most: so a block can stop between lines once the budget's time is
 * spent, overrunning it by no more than this.
 */
const MAX_LINE_TOKENIZE_MILLISECONDS = 10;

/** The time highlighting may take in one postProcess call outside withBudget. */
const DEFAULT_MILLISECONDS_PER_RENDER = 100;

/**
 * A highlighted block longer than this many times its source (in UTF-16 code units), plus the
 * allowance for its `<pre>`, stays plain. Ordinary code grows 11 to 17 times; a span per character
 * of a line, about sixty.
 */
const MAX_HIGHLIGHTED_GROWTH = 24;
const HIGHLIGHTED_BLOCK_ALLOWANCE = 512;

const MAX_CACHED_BLOCKS = 512;
/** Total size of the cache's keys (sources) and values (highlighted HTML), in UTF-16 code units. */
const MAX_CACHED_CODE_UNITS = 8 * 1024 * 1024;

/** The blocks remembered as stopped once on a cold thread (HighlightStoppedError.cold), and their size. */
const MAX_COLD_STOPPED_BLOCKS = 64;
const MAX_COLD_STOPPED_CODE_UNITS = 1024 * 1024;

/** The blocks remembered as cached plain after a stop, and their size. */
const MAX_STOPPED_BLOCKS = 256;
const MAX_STOPPED_CODE_UNITS = 2 * 1024 * 1024;

/**
 * A block whose time ran out in this many renders, on a warm grammar (CodeHighlighter.isWarm), is
 * left plain for DEFERRED_TIMED_OUT_MILLISECONDS without highlighting, then tried again once: so it
 * does not take a render's whole budget each time. One such render may be a pause or contention.
 */
const MAX_WARM_TIMEOUTS = 2;
const DEFERRED_TIMED_OUT_MILLISECONDS = 5 * 60 * 1000;

/** The blocks remembered as having run out of time, and their size. */
const MAX_TIMED_OUT_BLOCKS = 256;
const MAX_TIMED_OUT_CODE_UNITS = 2 * 1024 * 1024;

const BLOCK_MARKER = '<pre><code class="language-';

/**
 * A fenced block as remarkable and the main sanitizer emit it (TagTransformingSanitizer keeps only
 * a lower-case `language-X` class on `<code>`). `[^<]*` leaves out a block holding any element:
 * its text would not be the author's source. A new regex per call: a global one keeps `lastIndex`.
 */
const blockPattern = (): RegExp => /<pre><code class="language-([a-z0-9_+-]{1,30})">([^<]*)<\/code><\/pre>/g;

const HTML_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
    '&lt;': '<',
    '&gt;': '>',
    '&amp;': '&',
    '&quot;': '"',
    '&#39;': "'",
    '&#x27;': "'",
    '&nbsp;': ' '
});
const HTML_ENTITY_PATTERN = /&(?:lt|gt|amp|quot|nbsp|#39|#x27);/g;

/** Decodes the entities the sanitizer emits in text, in one pass so `&amp;lt;` stays a literal `&lt;`. */
function decodeEntities(text: string): string {
    return text.replace(HTML_ENTITY_PATTERN, (entity) => HTML_ENTITIES[entity] ?? entity);
}

/** The UTF-8 size of `code`, or undefined when it is over the highlight limit. */
function utf8SizeWithinLimit(code: string): number | undefined {
    // A UTF-16 code unit takes at least one UTF-8 byte: skip encoding a block that is surely too big.
    if (code.length > MAX_HIGHLIGHTED_BLOCK_UTF8_BYTES) return undefined;
    const utf8Bytes = new TextEncoder().encode(code).length;
    return utf8Bytes <= MAX_HIGHLIGHTED_BLOCK_UTF8_BYTES ? utf8Bytes : undefined;
}

const SHIKI_COLOR = [/^#[0-9a-fA-F]{3,8}$/];

/**
 * Second pass over Shiki's output, which is produced after the main sanitizer: exactly the tags,
 * classes and colour custom properties Shiki emits, nothing else.
 */
const SHIKI_OUTPUT_SANITIZE_CONFIG: sanitize.IOptions = {
    allowedTags: ['pre', 'code', 'span'],
    allowedAttributes: {
        pre: ['class', 'style', 'tabindex'],
        code: [],
        span: ['class', 'style']
    },
    allowedClasses: {
        pre: ['shiki', 'shiki-themes', /^github-(light|dark)$/],
        span: ['line']
    },
    allowedStyles: {
        '*': {
            '--shiki-light': SHIKI_COLOR,
            '--shiki-dark': SHIKI_COLOR,
            '--shiki-light-bg': SHIKI_COLOR,
            '--shiki-dark-bg': SHIKI_COLOR,
            '--shiki-light-font-style': [/^(italic|normal)$/],
            '--shiki-dark-font-style': [/^(italic|normal)$/],
            '--shiki-light-font-weight': [/^(bold|normal)$/],
            '--shiki-dark-font-weight': [/^(bold|normal)$/]
        }
    },
    allowedSchemes: []
};

/** How often a block's time ran out on a warm grammar, and until when it is left plain since. */
interface TimedOutBlock {
    warmTimeouts: number;
    deferredUntil: number;
}

interface CodeBlock {
    lang: string;
    code: string;
    utf8Bytes: number;
}

/**
 * Highlights `code` in `lang` a line at a time while `millisecondsLeft` gives time left; undefined
 * once it gives none. Throws on failure.
 */
export function highlightWithin(highlighter: CodeHighlighter, code: string, lang: string, millisecondsLeft: () => number): string | undefined {
    const block = highlighter.highlightBlock(code, lang);
    while (!block.done) {
        const timeLeft = millisecondsLeft();
        if (timeLeft <= 0) return undefined;
        block.tokenizeNextLine(Math.min(MAX_LINE_TOKENIZE_MILLISECONDS, timeLeft));
    }
    return block.toHtml();
}

/**
 * Shiki's `highlighted` HTML of `code` sanitized again (SHIKI_OUTPUT_SANITIZE_CONFIG), or null
 * when that is too large for the source: the block stays plain.
 */
export function finishHighlightedBlock(highlighted: string, code: string): string | null {
    const sanitized = sanitize(highlighted, SHIKI_OUTPUT_SANITIZE_CONFIG);
    return sanitized.length <= MAX_HIGHLIGHTED_GROWTH * code.length + HIGHLIGHTED_BLOCK_ALLOWANCE ? sanitized : null;
}

/** The blocks of rendered `html` to highlight, in their order. */
function highlightableBlocksIn(html: string): CodeBlock[] {
    const blocks: CodeBlock[] = [];
    if (!html.includes(BLOCK_MARKER)) return blocks;
    const pattern = blockPattern();
    for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
        const block = toHighlightableBlock(match[1], match[2]);
        if (block) blocks.push(block);
    }
    return blocks;
}

/** The block a blockPattern match stands for, when it is one to highlight. */
function toHighlightableBlock(fenceLanguage: string, encodedCode: string): CodeBlock | undefined {
    const lang = resolveHighlightLanguage(fenceLanguage);
    if (!lang) return undefined;
    const code = decodeEntities(encodedCode);
    const utf8Bytes = utf8SizeWithinLimit(code);
    return utf8Bytes === undefined ? undefined : {lang, code, utf8Bytes};
}

/**
 * Whether rendered `html` holds a fenced block SyntaxHighlightPlugin would highlight: one tagged
 * with a supported language, within the size limit. Callers use it to load the highlighter
 * (loadSyntaxHighlighter) only for bodies that need it.
 */
export function containsHighlightableCode(html: string): boolean {
    return highlightableBlocksIn(html).length > 0;
}

/**
 * The sources of the blocks in rendered `html` SyntaxHighlightPlugin would highlight, decoded, in
 * their order, by language (a Shiki name).
 */
export function highlightableCodeIn(html: string): Map<string, string[]> {
    const sources = new Map<string, string[]>();
    for (const block of highlightableBlocksIn(html)) {
        const langSources = sources.get(block.lang);
        if (langSources) langSources.push(block.code);
        else sources.set(block.lang, [block.code]);
    }
    return sources;
}

/** How SyntaxHighlightPlugin.cacheHighlighted gives an AsyncCodeHighlighter time. */
export interface AsyncHighlightTime {
    /** The time one block may take: one that runs out of it stays plain, cached so. */
    blockMilliseconds: number;
    /** The time left in all, read before each block (Infinity by default): a block cut short by it is not cached. */
    millisecondsLeft?: () => number;
    /** Ends the blocks still to highlight once aborted. */
    signal?: AbortSignal;
}

/**
 * Highlights fenced code blocks tagged with a supported language (SyntaxHighlightLanguages).
 * Runs as a postProcess step after the main sanitizer and sanitizes its own output again.
 * Untagged blocks, other languages, oversized blocks and inline code stay plain, and so does a
 * block that fails to highlight or whose highlighted HTML would be too large for its source.
 *
 * Highlighted blocks are cached by language and source, and served from the cache whether a
 * highlighter is loaded or not. Others are highlighted with the highlighter in the caller's thread
 * (getSyntaxHighlighter), once it is loaded and has their grammar; until then they stay plain
 * (uncached), counted as refused by the budget. Highlighting takes from a budget, checked before
 * each block and between the lines of one: the one given to withBudget, otherwise a time per
 * postProcess call. A block it refuses, or whose time runs out, stays plain, uncached. A block
 * served from the cache takes no time: once highlighted, it stays so while its blocks and bytes
 * fit. A block the highlighter had to stop from outside (HighlightStoppedError: its time ran out
 * inside one regex search) stays plain and counts as timed out, and the budget refuses the blocks
 * after it. It is cached plain, unless it was stopped on a cold thread for the first time: an
 * ordinary block may outrun its time while its grammar compiles, so it is tried again. A block
 * cached plain after a stop is served plain taking nothing, counted as refused (recordRefused), so
 * that the caller can leave it to a highlighter that can end a stalling block (a browser's worker);
 * a block cached plain for good (its highlighting failed, or grew too large) counts as nothing.
 * A block whose time ran out in MAX_WARM_TIMEOUTS renders on a warm grammar is left plain,
 * uncached, for DEFERRED_TIMED_OUT_MILLISECONDS, taking nothing and counted as refused, then tried
 * again: its time running out once more leaves it so for as long again.
 *
 * Without a highlighter in its thread (a browser), cacheHighlighted fills the cache with an
 * AsyncCodeHighlighter, and a render afterwards serves those blocks.
 */
export class SyntaxHighlightPlugin implements RendererPlugin {
    public name = 'syntax-highlight-plugin';

    private readonly cache = new HighlightCache(MAX_CACHED_BLOCKS, MAX_CACHED_CODE_UNITS);

    /** The blocks stopped once on a cold thread, null for each: stopped again, they are cached plain. */
    private readonly stoppedCold = new HighlightCache(MAX_COLD_STOPPED_BLOCKS, MAX_COLD_STOPPED_CODE_UNITS);

    /** The blocks cached plain after a stop, null for each. */
    private readonly stopped = new HighlightCache(MAX_STOPPED_BLOCKS, MAX_STOPPED_CODE_UNITS);

    /** The blocks whose time ran out on a warm grammar, not since highlighted or cached plain. */
    private readonly timedOut = new HighlightCache<TimedOutBlock>(MAX_TIMED_OUT_BLOCKS, MAX_TIMED_OUT_CODE_UNITS);

    private budget: HighlightBudget | undefined;

    /**
     * @param getHighlighter - the highlighter to use, undefined while it is not loaded
     * @param clock - the clock a timed out block's deferral is read from
     */
    public constructor(
        private readonly getHighlighter: () => CodeHighlighter | undefined = getSyntaxHighlighter,
        private readonly clock: Clock = () => performance.now()
    ) {}

    // An arrow function: DefaultRenderer calls plugin phases unbound.
    public postProcess = (html: string): string => {
        if (!html.includes(BLOCK_MARKER)) return html;
        const highlighter = this.getHighlighter();
        const budget = this.budget ?? new HighlightBudget(Infinity, Infinity, DEFAULT_MILLISECONDS_PER_RENDER);
        return html.replace(blockPattern(), (block: string, fenceLanguage: string, encodedCode: string) => {
            const highlightable = toHighlightableBlock(fenceLanguage, encodedCode);
            if (!highlightable) return block;
            return this.serveOrHighlight(highlighter, highlightable, budget) || block;
        });
    };

    /**
     * Runs `render`, taking every block this plugin highlights meanwhile from `budget`. A block
     * served highlighted from the cache counts against its blocks and bytes too, but not its time,
     * which it does not take: so a block once highlighted stays so after the time is spent.
     * `render` must be synchronous, so no other render on this shared instance can run while the
     * budget applies.
     */
    public withBudget<T>(budget: HighlightBudget, render: () => T): T {
        const previous = this.budget;
        this.budget = budget;
        try {
            return render();
        } finally {
            this.budget = previous;
        }
    }

    /** Whether rendered `html` holds a block to highlight that is not cached, highlighted or plain. */
    public hasUncachedCode(html: string): boolean {
        return highlightableBlocksIn(html).some(({lang, code}) => this.cache.get(lang, code) === undefined);
    }

    /**
     * Highlights the blocks of rendered `html` that are not cached with `highlighter`, one after
     * the other, each within the time `time` gives it, and caches them: a render afterwards serves
     * them. A block that stays plain for good (see AsyncCodeHighlighter), or runs out of its own
     * time, is cached plain. Ends once the time left or `time.signal` ends it. Resolves true when
     * it cached a highlighted block.
     */
    public async cacheHighlighted(html: string, highlighter: AsyncCodeHighlighter, time: AsyncHighlightTime): Promise<boolean> {
        const {blockMilliseconds, millisecondsLeft = () => Infinity, signal} = time;
        let cachedHighlighted = false;
        for (const {lang, code} of highlightableBlocksIn(html)) {
            if (this.cache.get(lang, code) !== undefined) continue;
            const timeLimitMs = Math.min(blockMilliseconds, millisecondsLeft());
            if (signal?.aborted || timeLimitMs <= 0) break;
            const highlighted = await highlighter.highlight(code, lang, timeLimitMs);
            if (highlighted === undefined && timeLimitMs < blockMilliseconds) continue;
            this.cache.set(lang, code, highlighted ?? null);
            if (highlighted) cachedHighlighted = true;
        }
        return cachedHighlighted;
    }

    /** The block's highlighted HTML, from the cache or highlighted within `budget`; null when it stays plain. */
    private serveOrHighlight(highlighter: CodeHighlighter | undefined, block: CodeBlock, budget: HighlightBudget): string | null {
        const {lang, code, utf8Bytes} = block;
        const cached = this.cache.get(lang, code);
        if (cached === null) {
            if (this.stopped.get(lang, code) !== undefined) budget.recordRefused();
            return null;
        }
        if (cached !== undefined) return budget.takeHighlighted(utf8Bytes) ? cached : null;
        if (!highlighter?.hasLanguage(lang) || this.isDeferred(lang, code)) {
            budget.recordRefused();
            return null;
        }
        if (!budget.take(utf8Bytes)) return null;
        return this.highlight(highlighter, block, budget) ?? null;
    }

    /** Whether the block is left plain for now, its time having run out too often (MAX_WARM_TIMEOUTS). */
    private isDeferred(lang: string, code: string): boolean {
        const timedOut = this.timedOut.get(lang, code);
        return timedOut !== undefined && this.clock() < timedOut.deferredUntil;
    }

    private recordTimedOut(lang: string, code: string, warm: boolean): void {
        if (!warm) return;
        const warmTimeouts = (this.timedOut.get(lang, code)?.warmTimeouts ?? 0) + 1;
        const deferredUntil = warmTimeouts >= MAX_WARM_TIMEOUTS ? this.clock() + DEFERRED_TIMED_OUT_MILLISECONDS : -Infinity;
        this.timedOut.set(lang, code, {warmTimeouts, deferredUntil});
    }

    /** The block's highlighted HTML, null when it stays plain, undefined when its time ran out. */
    private highlight(highlighter: CodeHighlighter, block: CodeBlock, budget: HighlightBudget): string | null | undefined {
        const {lang, code} = block;
        const warm = highlighter.isWarm?.(lang) ?? true;
        let highlighted: string | null;
        try {
            const finished = budget.spend(() => {
                const html = highlightWithin(highlighter, code, lang, () => budget.millisecondsLeft());
                return html === undefined ? undefined : finishHighlightedBlock(html, code);
            });
            // Not cached: with more time left, a later render may highlight it.
            if (finished === undefined) {
                budget.recordTimedOut();
                this.recordTimedOut(lang, code, warm);
                return undefined;
            }
            highlighted = finished;
        } catch (err) {
            if (!isHighlightStoppedError(err)) Log.log().warn({err, lang}, 'syntax-highlight-plugin: highlighting failed, the block stays plain');
            else {
                budget.recordStopped();
                if (err.cold && this.stoppedCold.get(lang, code) === undefined) {
                    this.stoppedCold.set(lang, code, null);
                    return undefined;
                }
                this.stopped.set(lang, code, null);
            }
            highlighted = null;
        }
        this.timedOut.delete(lang, code);
        this.cache.set(lang, code, highlighted);
        return highlighted;
    }
}
