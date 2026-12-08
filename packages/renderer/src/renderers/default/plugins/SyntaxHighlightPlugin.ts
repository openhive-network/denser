import sanitize from 'sanitize-html';
import {Log} from '../../../Log';
import type {RendererPlugin} from './RendererPlugin';
import {HighlightBudget} from './syntax-highlight/HighlightBudget';
import {HighlightCache} from './syntax-highlight/HighlightCache';
import {type CodeHighlighter, getSyntaxHighlighter} from './syntax-highlight/SyntaxHighlighterLoader';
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

interface CodeBlock {
    lang: string;
    code: string;
    utf8Bytes: number;
}

/** Highlights `code` a line at a time while `budget` has time left; undefined once it has none. */
function highlightWithin(highlighter: CodeHighlighter, {lang, code}: CodeBlock, budget: HighlightBudget): string | undefined {
    const block = highlighter.highlightBlock(code, lang);
    while (!block.done) {
        const millisecondsLeft = budget.millisecondsLeft();
        if (millisecondsLeft <= 0) return undefined;
        block.tokenizeNextLine(Math.min(MAX_LINE_TOKENIZE_MILLISECONDS, millisecondsLeft));
    }
    return block.toHtml();
}

const withinGrowthLimit = (highlighted: string, code: string): boolean =>
    highlighted.length <= MAX_HIGHLIGHTED_GROWTH * code.length + HIGHLIGHTED_BLOCK_ALLOWANCE;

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
    if (!html.includes(BLOCK_MARKER)) return false;
    const pattern = blockPattern();
    for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
        if (toHighlightableBlock(match[1], match[2])) return true;
    }
    return false;
}

/**
 * The sources of the blocks in rendered `html` SyntaxHighlightPlugin would highlight, decoded, in
 * their order, by language (a Shiki name).
 */
export function highlightableCodeIn(html: string): Map<string, string[]> {
    const sources = new Map<string, string[]>();
    if (!html.includes(BLOCK_MARKER)) return sources;
    const pattern = blockPattern();
    for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
        const block = toHighlightableBlock(match[1], match[2]);
        if (!block) continue;
        const langSources = sources.get(block.lang);
        if (langSources) langSources.push(block.code);
        else sources.set(block.lang, [block.code]);
    }
    return sources;
}

/**
 * Highlights fenced code blocks tagged with a supported language (SyntaxHighlightLanguages).
 * Runs as a postProcess step after the main sanitizer and sanitizes its own output again.
 * Untagged blocks, other languages, oversized blocks and inline code stay plain, and so does a
 * block that fails to highlight or whose highlighted HTML would be too large for its source.
 *
 * Highlights only once the highlighter is loaded (loadSyntaxHighlighter); until then it returns
 * its input, and a block whose grammar is not loaded stays plain (uncached). Highlighted blocks are cached by language and source. Highlighting takes from a
 * budget, checked before each block and between the lines of one: the one given to withBudget,
 * otherwise a time per postProcess call. A block it refuses, or whose time runs out, stays plain.
 * A block served from the cache takes no time: once highlighted, it stays so while its blocks and
 * bytes fit.
 */
export class SyntaxHighlightPlugin implements RendererPlugin {
    public name = 'syntax-highlight-plugin';

    private readonly cache = new HighlightCache(MAX_CACHED_BLOCKS, MAX_CACHED_CODE_UNITS);

    private budget: HighlightBudget | undefined;

    /** @param getHighlighter - the highlighter to use, undefined while it is not loaded */
    public constructor(private readonly getHighlighter: () => CodeHighlighter | undefined = getSyntaxHighlighter) {}

    // An arrow function: DefaultRenderer calls plugin phases unbound.
    public postProcess = (html: string): string => {
        if (!html.includes(BLOCK_MARKER)) return html;
        const highlighter = this.getHighlighter();
        if (!highlighter) return html;
        const budget = this.budget ?? new HighlightBudget(Infinity, Infinity, DEFAULT_MILLISECONDS_PER_RENDER);
        return html.replace(blockPattern(), (block: string, fenceLanguage: string, encodedCode: string) => {
            const highlightable = toHighlightableBlock(fenceLanguage, encodedCode);
            if (!highlightable || !highlighter.hasLanguage(highlightable.lang)) return block;
            const cached = this.cache.get(highlightable.lang, highlightable.code);
            if (cached === null) return block;
            if (cached !== undefined) return budget.takeHighlighted(highlightable.utf8Bytes) ? cached : block;
            if (!budget.take(highlightable.utf8Bytes)) return block;
            return this.highlight(highlighter, highlightable, budget) || block;
        });
    };

    /**
     * Runs `render`, taking every block this plugin highlights meanwhile from `budget`. A block
     * served highlighted from the cache counts against its blocks and bytes too, but not its time,
     * which it does not take: so a block once highlighted stays so after the time is spent. `render`
     * must be synchronous, so no other render on this shared instance can run while the budget
     * applies.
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

    private highlight(highlighter: CodeHighlighter, block: CodeBlock, budget: HighlightBudget): string | null {
        const {lang, code} = block;
        let highlighted: string | null;
        try {
            const sanitized = budget.spend(() => {
                const html = highlightWithin(highlighter, block, budget);
                return html === undefined ? undefined : sanitize(html, SHIKI_OUTPUT_SANITIZE_CONFIG);
            });
            // Not cached: with more time left, a later render may highlight it.
            if (sanitized === undefined) {
                budget.recordTimedOut();
                return null;
            }
            highlighted = withinGrowthLimit(sanitized, code) ? sanitized : null;
        } catch (err) {
            Log.log().warn({err, lang}, 'syntax-highlight-plugin: highlighting failed, the block stays plain');
            highlighted = null;
        }
        this.cache.set(lang, code, highlighted);
        return highlighted;
    }
}
