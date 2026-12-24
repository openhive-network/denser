import * as fs from 'fs';
import * as path from 'path';
import {expect} from 'chai';
import 'mocha';
import {DefaultRenderer, type RendererOptions} from '../DefaultRenderer';
import {HighlightBudget} from './syntax-highlight/HighlightBudget';
import {startTestHighlightThread} from './syntax-highlight/startTestHighlightThread';
import {
    type AsyncCodeHighlighter,
    type BlockHighlighter,
    type CodeHighlighter,
    getSyntaxHighlighter,
    HighlightStoppedError
} from './syntax-highlight/SyntaxHighlighterLoader';
import {HIGHLIGHT_LANGUAGES, setCodeHighlightingEnabled} from './syntax-highlight/SyntaxHighlightLanguages';
import {loadThreadHighlighter} from './syntax-highlight/ThreadHighlighter';
import {SyntaxHighlightPlugin, containsHighlightableCode, highlightableCodeIn} from './SyntaxHighlightPlugin';

/** Loads `langs` (every grammar by default) in the test highlight thread, as the server does. */
const loadSyntaxHighlighter = (langs: Iterable<string> = Object.values(HIGHLIGHT_LANGUAGES)) => loadThreadHighlighter(langs, startTestHighlightThread);

const XSS_PAYLOAD_DIR = path.join(__dirname, '../../../../test-data/xss-payloads');

function loadXssPayloads(): string[] {
    return fs
        .readdirSync(XSS_PAYLOAD_DIR)
        .filter((file) => file.endsWith('.json'))
        .flatMap((file) => JSON.parse(fs.readFileSync(path.join(XSS_PAYLOAD_DIR, file), 'utf-8')).payloads)
        .map(({payload}: {payload: string}) => payload);
}

interface ParsedTag {
    tag: string;
    name: string;
    attributes: Record<string, string>;
}

/** The tags of sanitized `html`, whose attribute values hold no raw `>` (the sanitizer escapes it). */
function parseTags(html: string): ParsedTag[] {
    return (html.match(/<[a-z][a-z0-9]*[^>]*>/gi) ?? []).map((tag) => {
        const attributes: Record<string, string> = {};
        for (const [, attribute, value] of tag.matchAll(/\s([a-z][a-z0-9:-]*)(?:="([^"]*)")?/gi)) {
            attributes[attribute.toLowerCase()] = value ?? '';
        }
        return {tag, name: (/^<([a-z0-9]+)/i.exec(tag)?.[1] ?? '').toLowerCase(), attributes};
    });
}

/** What may never reach the output: script tags, event handlers, javascript: URLs. */
function findActiveMarkup(html: string): string[] {
    return parseTags(html).flatMap(({tag, name, attributes}) => [
        ...(name === 'script' ? [`script: ${tag}`] : []),
        ...Object.keys(attributes)
            .filter((attribute) => attribute.startsWith('on'))
            .map((attribute) => `handler ${attribute}: ${tag}`),
        ...['href', 'src'].filter((attribute) => /^\s*javascript:/i.test(attributes[attribute] ?? '')).map((attribute) => `javascript: in ${attribute}: ${tag}`)
    ]);
}

/** What a highlighted block may hold: Shiki's tags, and in `style` only its colour custom properties. */
function findUnexpectedMarkupInHighlightedBlocks(html: string): string[] {
    const issues: string[] = [];
    for (const highlighted of html.match(/<pre class="shiki[\s\S]*?<\/pre>/g) ?? []) {
        for (const {tag, name, attributes} of parseTags(highlighted)) {
            if (!['pre', 'code', 'span'].includes(name)) issues.push(`tag ${tag}`);
            for (const [attribute, value] of Object.entries(attributes)) {
                if (!['class', 'style', 'tabindex'].includes(attribute)) issues.push(`attribute ${attribute} in ${tag}`);
                const declarations = attribute === 'style' ? value.split(';').filter(Boolean) : [];
                if (!declarations.every((declaration) => /^--shiki-[a-z-]+:[#0-9a-z]+$/i.test(declaration))) issues.push(`style in ${tag}`);
            }
        }
    }
    return issues;
}

const block = (lang: string, code: string) => `<pre><code class="language-${lang}">${code}</code></pre>`;
const countHighlighted = (html: string) => (html.match(/<pre class="shiki/g) ?? []).length;

/**
 * Runs `render` on `plugin` with no time limit: under the default per-render budget a busy host
 * leaves a block plain, so a test asserting Shiki output must not depend on it.
 */
const withoutTimeLimit = <T>(plugin: SyntaxHighlightPlugin, render: () => T): T => plugin.withBudget(new HighlightBudget(Infinity, Infinity), render);

/** A block highlighter with nothing to tokenize, its HTML `html`. */
function doneBlock(html: string): BlockHighlighter {
    return {done: true, tokenizeNextLine: () => 0, toHtml: () => html};
}

/** A clock that moves only when a stub highlighter spends time. */
interface FakeClock {
    now: number;
    lineTimeLimits: number[];
}

interface FixedCostOptions {
    /** What isWarm answers. */
    warm?: boolean;
    /** Whether a line takes its whole `msPerLine` past its time limit, as one under the thread's stop bound does. */
    overrunsLimit?: boolean;
}

/**
 * A highlighter that spends `msPerLine` on each line, or the line's time limit when that is less
 * (as Shiki stops a line at its limit) unless `overrunsLimit`, on `clock`.
 */
function fixedCostHighlighter(clock: FakeClock, msPerLine: number, {warm = true, overrunsLimit = false}: FixedCostOptions = {}): CodeHighlighter {
    return {
        hasLanguage: () => true,
        isWarm: () => warm,
        highlightBlock: (code) => {
            const lines = code.split('\n');
            let tokenized = 0;
            return {
                get done() {
                    return tokenized >= lines.length;
                },
                tokenizeNextLine: (timeLimitMs) => {
                    clock.lineTimeLimits.push(timeLimitMs);
                    clock.now += overrunsLimit ? msPerLine : Math.min(msPerLine, timeLimitMs);
                    return lines[tokenized++].length;
                },
                toHtml: () => `<pre class="shiki"><code>${code}</code></pre>`
            };
        }
    };
}

describe('SyntaxHighlightPlugin', () => {
    before(async function () {
        this.timeout(60000);
        expect(await loadSyntaxHighlighter()).to.equal(true);
    });

    // A line that outran its time on a busy machine hands highlighting to a standby thread that may
    // still be loading (or, past the stop limit, turns it off for a while): each test starts once
    // the highlighter has every grammar again.
    beforeEach(async function () {
        this.timeout(90000);
        const allLoaded = () => Object.values(HIGHLIGHT_LANGUAGES).every((lang) => getSyntaxHighlighter()?.hasLanguage(lang));
        const deadline = Date.now() + 85000;
        while (!allLoaded()) {
            if (Date.now() > deadline) throw new Error('timed out waiting for the highlighter');
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    });

    describe('postProcess (unit)', () => {
        const plugin = new SyntaxHighlightPlugin();
        const highlight = (html: string) => withoutTimeLimit(plugin, () => plugin.postProcess(html));

        it('returns input unchanged when no fenced blocks present', () => {
            const html = '<p>hello</p>';
            expect(plugin.postProcess(html)).to.equal(html);
        });

        it('returns input unchanged when block has no language class', () => {
            const html = '<pre><code>plain text\n</code></pre>';
            expect(plugin.postProcess(html)).to.equal(html);
        });

        it('returns input unchanged for unsupported languages', () => {
            const html = block('cobol', 'DISPLAY "HI"\n');
            expect(plugin.postProcess(html)).to.equal(html);
        });

        it('does not treat Object.prototype names as languages', () => {
            for (const lang of ['constructor', 'tostring', '__proto__', 'hasownproperty']) {
                const html = block(lang, 'x\n');
                expect(plugin.postProcess(html), `lang=${lang}`).to.equal(html);
            }
        });

        it('highlights blocks tagged with a known language', () => {
            const out = highlight(block('js', 'const x = 1;\n'));
            expect(out).to.include('class="shiki');
            expect(out).to.include('--shiki-light');
            expect(out).to.include('--shiki-dark');
        });

        it('highlights every whitelisted language and alias', function () {
            // compiles every grammar once
            this.timeout(20000);
            for (const lang of Object.keys(HIGHLIGHT_LANGUAGES)) {
                const out = highlight(block(lang, 'x = 1\n'));
                expect(out, `lang=${lang}`).to.include('class="shiki');
            }
        });

        it('decodes HTML entities in code text before highlighting', () => {
            // The source held `<`, `>` and `&`, which the sanitizer escaped: Shiki must see the
            // decoded characters and escape them once in its output.
            const out = highlight(block('cpp', 'int x = 1 &lt; 2 &amp;&amp; 3 &gt; 0;\n'));
            expect(out).to.include('&lt;');
            expect(out).to.include('&gt;');
            expect(out).to.include('&amp;');
            expect(out).to.not.include('&amp;lt;');
            expect(out).to.not.include('&amp;gt;');
        });

        it('escapes script tags appearing as code content', () => {
            // Shiki may split the text into several spans, so "&lt;script&gt;" need not appear
            // contiguously: the invariant is that no executable <script> reaches the output.
            const out = highlight(block('js', '&lt;script&gt;alert(1)&lt;/script&gt;\n'));
            expect(out).to.include('class="shiki');
            expect(out).to.not.match(/<script[^>]*>/i);
            expect(out).to.not.match(/<\/script>/i);
            expect(out).to.include('&lt;');
            expect(out).to.include('&gt;');
        });

        it('leaves a block over 16 KiB of UTF-8 plain', () => {
            const html = block('js', 'x'.repeat(16 * 1024 + 1));
            expect(plugin.postProcess(html)).to.equal(html);
        });

        it('counts the size limit in UTF-8 bytes, not characters', () => {
            // 6000 three-byte characters: 6000 UTF-16 code units, 18000 UTF-8 bytes.
            const html = block('js', '€'.repeat(6000));
            expect(plugin.postProcess(html)).to.equal(html);
            expect(highlight(block('js', '€'.repeat(5000)))).to.include('class="shiki');
        });

        it('leaves a block holding an element plain', () => {
            const html = block('js', 'a <a href="https://example.com">link</a> b');
            expect(plugin.postProcess(html)).to.equal(html);
        });

        it('handles multiple blocks in one document independently', () => {
            const blocks = [block('js', 'a;\n'), '<pre><code>plain\n</code></pre>', block('cpp', 'int x;\n')].join('');
            const out = highlight(blocks);
            expect((out.match(/class="shiki/g) || []).length).to.equal(2);
            expect(out).to.include('<pre><code>plain\n</code></pre>');
        });

        it('produces output that passes the second-pass sanitize without losing colour info', () => {
            const out = highlight(block('js', 'const x = 1;\n'));
            expect(out).to.match(/--shiki-light:#[0-9a-fA-F]{3,8}/);
            expect(out).to.match(/--shiki-dark:#[0-9a-fA-F]{3,8}/);
            expect(out).to.not.match(/on\w+=/);
            expect(out).to.not.include('<script');
        });

        it('renders the same block identically every time', () => {
            const html = block('python', 'def f():\n    return 1\n');
            const fresh = new SyntaxHighlightPlugin();
            expect(withoutTimeLimit(fresh, () => fresh.postProcess(html))).to.equal(highlight(html));
        });
    });

    describe('with an injected highlighter', () => {
        const countingHighlighter = (highlightBlock: CodeHighlighter['highlightBlock'], hasLanguage: CodeHighlighter['hasLanguage'] = () => true) => {
            const calls: string[] = [];
            const highlighter: CodeHighlighter = {
                hasLanguage,
                highlightBlock: (code, lang) => {
                    calls.push(`${lang}:${code}`);
                    return highlightBlock(code, lang);
                }
            };
            return {calls, highlighter};
        };

        it('returns its input while no highlighter is loaded', () => {
            const html = block('js', 'a;\n');
            expect(new SyntaxHighlightPlugin(() => undefined).postProcess(html)).to.equal(html);
        });

        it('leaves a block whose grammar is not loaded plain, uncached, refused but taking nothing from the budget', () => {
            let pythonLoaded = false;
            const {calls, highlighter} = countingHighlighter(
                (_code, lang) => doneBlock(`<pre class="shiki"><code>${lang}</code></pre>`),
                (lang) => lang !== 'python' || pythonLoaded
            );
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            const html = block('python', 'a\n') + block('js', 'a;\n');
            const budget = new HighlightBudget(1, 64 * 1024);
            expect(plugin.withBudget(budget, () => plugin.postProcess(html))).to.equal(block('python', 'a\n') + '<pre class="shiki"><code>javascript</code></pre>');
            expect(budget.refusedBlocks).to.equal(1);
            pythonLoaded = true;
            expect(plugin.postProcess(html)).to.equal('<pre class="shiki"><code>python</code></pre><pre class="shiki"><code>javascript</code></pre>');
            expect(calls).to.deep.equal(['javascript:a;\n', 'python:a\n']);
        });

        it('serves a repeated block from the cache', () => {
            const shiki = getSyntaxHighlighter();
            if (!shiki) throw new Error('the highlighter is not loaded');
            const {calls, highlighter} = countingHighlighter((code, lang) => shiki.highlightBlock(code, lang));
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            const html = block('js', 'a;\n') + block('python', 'a\n');
            const first = withoutTimeLimit(plugin, () => plugin.postProcess(html));
            expect(plugin.postProcess(html)).to.equal(first);
            expect(plugin.postProcess(block('js', 'a;\n'))).to.include('class="shiki');
            expect(calls).to.deep.equal(['javascript:a;\n', 'python:a\n']);
        });

        it('keys the cache by language as well as source', () => {
            const {calls, highlighter} = countingHighlighter((_code, lang) => doneBlock(`<pre class="shiki"><code>${lang}</code></pre>`));
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            plugin.postProcess(block('js', 'x\n'));
            plugin.postProcess(block('ts', 'x\n'));
            plugin.postProcess(block('javascript', 'x\n'));
            expect(calls).to.deep.equal(['javascript:x\n', 'typescript:x\n']);
        });

        it('falls back to the plain block, once, when highlighting throws', () => {
            const {calls, highlighter} = countingHighlighter(() => {
                throw new Error('grammar exploded');
            });
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            const html = `<p>before</p>${block('js', 'a;\n')}<p>after</p>`;
            expect(plugin.postProcess(html)).to.equal(html);
            expect(plugin.postProcess(html)).to.equal(html);
            expect(calls).to.have.length(1);
        });

        it('strips markup and styles the highlighter output was not expected to carry', () => {
            const hostile =
                '<pre class="shiki evil" style="--shiki-light:#fff;background:url(https://x.example/)" onclick="alert(1)">' +
                '<code><span class="line" style="--shiki-dark:red;--shiki-light:#000"><img src=x onerror=alert(1)>a</span>' +
                '<a href="javascript:alert(1)">b</a><script>alert(1)</script></code></pre>';
            const plugin = new SyntaxHighlightPlugin(() => ({hasLanguage: () => true, highlightBlock: () => doneBlock(hostile)}));
            const out = plugin.postProcess(block('js', 'a\n'));
            expect(out).to.equal('<pre class="shiki" style="--shiki-light:#fff"><code><span class="line" style="--shiki-light:#000">a</span>b</code></pre>');
        });

        it('leaves a block whose highlighting was stopped plain, cached so, counted timed out, then refused on later renders', () => {
            const {calls, highlighter} = countingHighlighter((_code, lang) => ({
                done: false,
                tokenizeNextLine: () => {
                    throw new HighlightStoppedError(lang);
                },
                toHtml: () => ''
            }));
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            const html = block('go', 'a\n');
            const budget = new HighlightBudget(40, 128 * 1024, 200);
            expect(plugin.withBudget(budget, () => plugin.postProcess(html))).to.equal(html);
            expect(budget.timedOutBlocks).to.equal(1);
            const later = new HighlightBudget(40, 128 * 1024, 200);
            expect(plugin.withBudget(later, () => plugin.postProcess(html))).to.equal(html);
            expect(later.refusedBlocks).to.equal(1);
            expect(later.timedOutBlocks).to.equal(0);
            expect(later.millisecondsLeft()).to.equal(200);
            expect(calls).to.deep.equal(['go:a\n']);
        });

        it('tells a stop thrown by another copy of the highlighter module (as the server instrumentation bundle does)', () => {
            const foreignStopped: unique symbol = Symbol.for('@hive/renderer/highlight-stopped');
            /** HighlightStoppedError as another copy of SyntaxHighlighterLoader defines it: a different class. */
            class ForeignStoppedError extends Error {
                public readonly [foreignStopped] = true;
                public readonly cold = false;
            }
            const {calls, highlighter} = countingHighlighter(() => ({
                done: false,
                tokenizeNextLine: () => {
                    throw new ForeignStoppedError('highlighting go outran its time and was stopped');
                },
                toHtml: () => ''
            }));
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            const html = block('go', 'stall\n') + block('css', 'b\n');
            const budget = new HighlightBudget(40, 128 * 1024, 200);
            expect(plugin.withBudget(budget, () => plugin.postProcess(html))).to.equal(html);
            expect(budget.timedOutBlocks).to.equal(1);
            expect(budget.refusedBlocks).to.equal(1);
            expect(calls).to.deep.equal(['go:stall\n']);
        });

        it('counts a block cached plain because its highlighting failed as neither refused nor timed out', () => {
            const plugin = new SyntaxHighlightPlugin(() => ({
                hasLanguage: () => true,
                highlightBlock: () => {
                    throw new Error('grammar exploded');
                }
            }));
            const html = block('js', 'a;\n');
            for (let render = 0; render < 2; render++) {
                const budget = new HighlightBudget(40, 128 * 1024, 200);
                expect(plugin.withBudget(budget, () => plugin.postProcess(html))).to.equal(html);
                expect(budget.refusedBlocks).to.equal(0);
                expect(budget.timedOutBlocks).to.equal(0);
            }
        });

        it('refuses every block after one whose highlighting was stopped, within the same budget', () => {
            const {calls, highlighter} = countingHighlighter((code, lang) =>
                code === 'stall\n'
                    ? {
                          done: false,
                          tokenizeNextLine: () => {
                              throw new HighlightStoppedError(lang);
                          },
                          toHtml: () => ''
                      }
                    : doneBlock(`<pre class="shiki"><code>${code}</code></pre>`)
            );
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            const html = block('go', 'stall\n') + block('go', 'a\n') + block('css', 'b\n');
            const budget = new HighlightBudget(40, 128 * 1024, 200);
            expect(plugin.withBudget(budget, () => plugin.postProcess(html))).to.equal(html);
            expect(budget.timedOutBlocks).to.equal(1);
            expect(budget.refusedBlocks).to.equal(2);
            expect(countHighlighted(plugin.withBudget(new HighlightBudget(40, 128 * 1024, 200), () => plugin.postProcess(html)))).to.equal(2);
            expect(calls).to.deep.equal(['go:stall\n', 'go:a\n', 'css:b\n']);
        });

        it('tries a block stopped on a cold thread again, caching it plain only once it is stopped again', () => {
            let stops = 1;
            const {calls, highlighter} = countingHighlighter((code, lang) =>
                stops-- > 0
                    ? {
                          done: false,
                          tokenizeNextLine: () => {
                              throw new HighlightStoppedError(lang, true);
                          },
                          toHtml: () => ''
                      }
                    : doneBlock(`<pre class="shiki"><code>${code}</code></pre>`)
            );
            const plugin = new SyntaxHighlightPlugin(() => highlighter);
            const html = block('go', 'a\n');
            const coldStop = new HighlightBudget(40, 128 * 1024, 200);
            expect(plugin.withBudget(coldStop, () => plugin.postProcess(html))).to.equal(html);
            expect(coldStop.timedOutBlocks).to.equal(1);
            expect(plugin.hasUncachedCode(html)).to.equal(true);
            expect(countHighlighted(plugin.postProcess(html))).to.equal(1);

            const stalling = block('go', 'stall\n');
            stops = 2;
            expect(plugin.postProcess(stalling)).to.equal(stalling);
            expect(plugin.postProcess(stalling)).to.equal(stalling);
            expect(plugin.hasUncachedCode(stalling)).to.equal(false);
            expect(plugin.postProcess(stalling)).to.equal(stalling);
            expect(calls).to.deep.equal(['go:a\n', 'go:a\n', 'go:stall\n', 'go:stall\n']);
        });
    });

    describe('cacheHighlighted', () => {
        /** An AsyncCodeHighlighter answering `answer(code)`, its calls and their time limits recorded. */
        const asyncHighlighter = (answer: (code: string) => string | null | undefined) => {
            const calls: {code: string; lang: string; timeLimitMs: number}[] = [];
            const highlighter: AsyncCodeHighlighter = {
                highlight: (code, lang, timeLimitMs) => {
                    calls.push({code, lang, timeLimitMs});
                    return Promise.resolve(answer(code));
                }
            };
            return {calls, highlighter};
        };
        const highlightedAs = (code: string) => `<pre class="shiki"><code>${code}</code></pre>`;

        it('highlights the blocks a render leaves plain, which later renders serve with no highlighter', async () => {
            const plugin = new SyntaxHighlightPlugin(() => undefined);
            const html = block('js', 'a;') + block('python', 'b') + block('cobol', 'c') + block('js', 'a;');
            const {calls, highlighter} = asyncHighlighter(highlightedAs);
            expect(plugin.hasUncachedCode(html)).to.equal(true);
            expect(plugin.postProcess(html)).to.equal(html);
            expect(await plugin.cacheHighlighted(html, highlighter, {blockMilliseconds: 1000})).to.equal(true);
            expect(calls.map(({code, lang}) => `${lang}:${code}`)).to.deep.equal(['javascript:a;', 'python:b']);
            expect(plugin.postProcess(html)).to.equal(highlightedAs('a;') + highlightedAs('b') + block('cobol', 'c') + highlightedAs('a;'));
            expect(plugin.hasUncachedCode(html)).to.equal(false);
        });

        it('gives each block its own time, at most the time left, and stops once none is left', async () => {
            const plugin = new SyntaxHighlightPlugin(() => undefined);
            const html = block('js', 'a') + block('js', 'b') + block('js', 'c');
            const left = [1500, 300, 0];
            const {calls, highlighter} = asyncHighlighter(highlightedAs);
            await plugin.cacheHighlighted(html, highlighter, {blockMilliseconds: 1000, millisecondsLeft: () => left.shift() ?? 0});
            expect(calls.map(({timeLimitMs}) => timeLimitMs)).to.deep.equal([1000, 300]);
            expect(plugin.postProcess(html)).to.equal(highlightedAs('a') + highlightedAs('b') + block('js', 'c'));
        });

        it('gives up on a block that stays plain or runs out of its own time, not on one cut short by the time left', async () => {
            const plugin = new SyntaxHighlightPlugin(() => undefined);
            const answers: Record<string, string | null | undefined> = {plain: null, slow: undefined, cut: undefined};
            const {highlighter} = asyncHighlighter((code) => answers[code]);
            const html = block('js', 'plain') + block('js', 'slow');
            expect(await plugin.cacheHighlighted(html, highlighter, {blockMilliseconds: 1000})).to.equal(false);
            expect(plugin.hasUncachedCode(html)).to.equal(false);
            const cut = block('js', 'cut');
            await plugin.cacheHighlighted(cut, highlighter, {blockMilliseconds: 1000, millisecondsLeft: () => 10});
            expect(plugin.hasUncachedCode(cut)).to.equal(true);
        });

        it('highlights no more blocks once its signal is aborted', async () => {
            const plugin = new SyntaxHighlightPlugin(() => undefined);
            const controller = new AbortController();
            const {calls, highlighter} = asyncHighlighter((code) => {
                controller.abort();
                return highlightedAs(code);
            });
            await plugin.cacheHighlighted(block('js', 'a') + block('js', 'b'), highlighter, {blockMilliseconds: 1000, signal: controller.signal});
            expect(calls).to.have.length(1);
        });
    });

    describe('withBudget', () => {
        const countPlain = (html: string) => (html.match(/<pre><code class="language-/g) ?? []).length;

        it('highlights at most the budgeted number of blocks across every render it wraps', () => {
            const plugin = new SyntaxHighlightPlugin();
            const bodies = Array.from({length: 200}, (_, i) => block('js', `const x${i} = ${i};\n`));
            const budget = new HighlightBudget(5, 64 * 1024);
            const out = plugin.withBudget(budget, () => bodies.map((body) => plugin.postProcess(body)).join(''));
            expect(countHighlighted(out)).to.equal(5);
            expect(countPlain(out)).to.equal(195);
            expect(budget.refusedBlocks).to.equal(195);
        });

        it('counts blocks served from the cache against the budget', () => {
            const plugin = new SyntaxHighlightPlugin();
            const html = block('js', 'a;\n');
            plugin.postProcess(html);
            const out = plugin.withBudget(new HighlightBudget(1, 64 * 1024), () => plugin.postProcess(html + html));
            expect(countHighlighted(out)).to.equal(1);
            expect(out).to.include(html);
        });

        it('leaves a block plain once the total UTF-8 size would exceed the budget', () => {
            const plugin = new SyntaxHighlightPlugin();
            // 3000 three-byte characters: 9000 bytes, of which only one block fits in 10000.
            const big = block('js', '€'.repeat(3000));
            const small = block('js', 'a;\n');
            const out = plugin.withBudget(new HighlightBudget(10, 10000), () => plugin.postProcess(big + big + small));
            expect(countHighlighted(out)).to.equal(2);
            expect(out).to.include(big);
            expect(out).to.not.include(small);
        });

        it('applies no budget outside withBudget, even after a render that threw', () => {
            // A highlighter that takes no time: only a leaked block or byte budget leaves a block plain.
            const plugin = new SyntaxHighlightPlugin(() => ({
                hasLanguage: () => true,
                highlightBlock: (_code, lang) => doneBlock(`<pre class="shiki"><code>${lang}</code></pre>`)
            }));
            expect(() =>
                plugin.withBudget(new HighlightBudget(0, 0), () => {
                    throw new Error('render failed');
                })
            ).to.throw('render failed');
            expect(countHighlighted(plugin.postProcess(block('js', 'a;\n') + block('python', 'a\n')))).to.equal(2);
        });

        it('takes nothing from the budget for blocks that are not highlighted anyway', () => {
            const plugin = new SyntaxHighlightPlugin();
            const budget = new HighlightBudget(1, 64 * 1024);
            const html = block('cobol', 'x\n') + '<pre><code>plain\n</code></pre>' + block('js', 'x'.repeat(16 * 1024 + 1)) + block('js', 'a;\n');
            expect(countHighlighted(plugin.withBudget(budget, () => plugin.postProcess(html)))).to.equal(1);
            expect(budget.refusedBlocks).to.equal(0);
        });
    });

    describe('withBudget, in time', () => {
        const BUDGET_MS = 200;
        const countPlain = (html: string) => (html.match(/<pre><code class="language-/g) ?? []).length;
        const lines = (count: number, prefix: string) => Array.from({length: count}, (_, i) => `${prefix}${i};`).join('\n');

        const setUp = (msPerLine: number) => {
            const clock: FakeClock = {now: 0, lineTimeLimits: []};
            const plugin = new SyntaxHighlightPlugin(() => fixedCostHighlighter(clock, msPerLine));
            const budget = new HighlightBudget(Infinity, Infinity, BUDGET_MS, () => clock.now);
            return {clock, plugin, budget};
        };

        it('stops highlighting many blocks once the time is spent', () => {
            const {clock, plugin, budget} = setUp(4);
            const html = Array.from({length: 100}, (_, i) => block('js', lines(3, `b${i}x`))).join('');
            const out = plugin.withBudget(budget, () => plugin.postProcess(html));
            expect(clock.now).to.be.at.most(BUDGET_MS);
            // 12 ms a block: 16 fit, the 17th runs out between its lines.
            expect(countHighlighted(out)).to.equal(16);
            expect(countPlain(out)).to.equal(84);
            expect(budget.timedOutBlocks).to.equal(84);
            expect(budget.refusedBlocks).to.equal(0);
        });

        it('leaves one block plain that would take longer than the budget', () => {
            const {clock, plugin, budget} = setUp(1);
            const html = block('js', lines(1000, 'x'));
            expect(plugin.withBudget(budget, () => plugin.postProcess(html))).to.equal(html);
            expect(clock.now).to.be.at.most(BUDGET_MS);
            expect(budget.timedOutBlocks).to.equal(1);
        });

        it('shares the time between every body of one render', () => {
            const {clock, plugin, budget} = setUp(3);
            const bodies = Array.from({length: 50}, (_, i) => `<p>${i}</p>${block('python', lines(5, `b${i}x`))}${block('js', lines(5, `c${i}x`))}`);
            const out = plugin.withBudget(budget, () => bodies.map((body) => plugin.postProcess(body)).join(''));
            expect(clock.now).to.be.at.most(BUDGET_MS);
            expect(countHighlighted(out)).to.equal(13);
            expect(countPlain(out)).to.equal(87);
        });

        it('gives a line no more than a small time limit, nor more than the time left', () => {
            const {clock, plugin, budget} = setUp(7);
            plugin.withBudget(budget, () => plugin.postProcess(block('js', lines(40, 'x'))));
            expect(Math.max(...clock.lineTimeLimits)).to.equal(10);
            expect(clock.lineTimeLimits[clock.lineTimeLimits.length - 1]).to.equal(BUDGET_MS - 7 * (clock.lineTimeLimits.length - 1));
        });

        it('highlights a block that ran out of time in a later render with time left', () => {
            const {clock, plugin, budget} = setUp(5);
            const html = block('js', lines(100, 'x'));
            expect(plugin.withBudget(budget, () => plugin.postProcess(html))).to.equal(html);
            const later = new HighlightBudget(Infinity, Infinity, 1000, () => clock.now);
            expect(countHighlighted(plugin.withBudget(later, () => plugin.postProcess(html)))).to.equal(1);
        });

        it('serves a block highlighted before from the cache once the time is spent', () => {
            const {clock, plugin, budget} = setUp(4);
            const cached = block('js', lines(3, 'a'));
            const fresh = block('js', lines(3, 'b'));
            expect(countHighlighted(plugin.withBudget(budget, () => plugin.postProcess(cached)))).to.equal(1);
            plugin.withBudget(budget, () => plugin.postProcess(block('js', lines(100, 'x'))));
            expect(budget.millisecondsLeft()).to.be.at.most(0);
            const timeBefore = clock.now;
            const out = plugin.withBudget(budget, () => plugin.postProcess(cached + fresh));
            expect(countHighlighted(out)).to.equal(1);
            expect(out).to.include(fresh);
            expect(clock.now).to.equal(timeBefore);
        });

        it('still counts a block served from the cache against the blocks and bytes', () => {
            const {plugin} = setUp(4);
            const html = block('js', lines(3, 'a'));
            plugin.postProcess(html);
            const spentTime = new HighlightBudget(1, 64 * 1024, 0);
            expect(countHighlighted(plugin.withBudget(spentTime, () => plugin.postProcess(html + html)))).to.equal(1);
            expect(spentTime.refusedBlocks).to.equal(1);
            const tooFewBytes = new HighlightBudget(10, 4, 0);
            expect(plugin.withBudget(tooFewBytes, () => plugin.postProcess(html))).to.equal(html);
            expect(tooFewBytes.refusedBlocks).to.equal(1);
        });

        it('highlights in the next server render a block that outran a whole render on a cold grammar, however often', () => {
            const clock: FakeClock = {now: 0, lineTimeLimits: []};
            let msPerLine = 10;
            const plugin = new SyntaxHighlightPlugin(() => fixedCostHighlighter(clock, msPerLine, {warm: false}), () => clock.now);
            const html = block('js', lines(30, 'a')) + block('js', lines(3, 'b'));
            for (let render = 0; render < 3; render++) {
                const slowRender = new HighlightBudget(40, 128 * 1024, BUDGET_MS, () => clock.now);
                expect(countHighlighted(plugin.withBudget(slowRender, () => plugin.postProcess(html)))).to.equal(0);
                expect(slowRender.timedOutBlocks).to.equal(2);
            }
            msPerLine = 1;
            const next = new HighlightBudget(40, 128 * 1024, BUDGET_MS, () => clock.now);
            expect(countHighlighted(plugin.withBudget(next, () => plugin.postProcess(html)))).to.equal(2);
        });

        describe('a block whose time runs out on a warm grammar', () => {
            const DEFERRAL_MS = 5 * 60 * 1000;
            const slowBlock = block('go', lines(20, 'a'));

            const setUpSlow = () => {
                const clock: FakeClock = {now: 0, lineTimeLimits: []};
                const state = {msPerLine: 20};
                const plugin = new SyntaxHighlightPlugin(() => fixedCostHighlighter(clock, state.msPerLine, {overrunsLimit: true}), () => clock.now);
                const render = (html = slowBlock) => {
                    const budget = new HighlightBudget(40, 128 * 1024, BUDGET_MS, () => clock.now);
                    const startedAt = clock.now;
                    const out = plugin.withBudget(budget, () => plugin.postProcess(html));
                    return {out, budget, spent: clock.now - startedAt};
                };
                return {clock, state, render};
            };

            it('spends the budget in two renders, then is left plain, refused, taking no time until the deferral ends', () => {
                const {render} = setUpSlow();
                for (let i = 0; i < 2; i++) {
                    const {out, budget, spent} = render();
                    expect(out).to.equal(slowBlock);
                    expect(spent).to.be.at.least(BUDGET_MS);
                    expect(budget.timedOutBlocks).to.equal(1);
                }
                for (let i = 0; i < 3; i++) {
                    const {out, budget, spent} = render();
                    expect(out).to.equal(slowBlock);
                    expect(spent).to.equal(0);
                    expect(budget.refusedBlocks).to.equal(1);
                    expect(budget.timedOutBlocks).to.equal(0);
                }
            });

            it('is tried again once the deferral ends, and left plain for as long again when its time runs out once more', () => {
                const {clock, render} = setUpSlow();
                render();
                render();
                clock.now += DEFERRAL_MS - 1;
                expect(render().spent).to.equal(0);
                clock.now += 1;
                const retry = render();
                expect(retry.spent).to.be.at.least(BUDGET_MS);
                expect(retry.budget.timedOutBlocks).to.equal(1);
                expect(render().spent).to.equal(0);
                clock.now += DEFERRAL_MS;
                expect(render().spent).to.be.at.least(BUDGET_MS);
            });

            it('highlights it once the deferral ends when it now fits the budget', () => {
                const {clock, state, render} = setUpSlow();
                render();
                render();
                state.msPerLine = 1;
                expect(countHighlighted(render().out)).to.equal(0);
                clock.now += DEFERRAL_MS;
                expect(countHighlighted(render().out)).to.equal(1);
            });

            it('is highlighted in the next render after its time ran out once', () => {
                const {state, render} = setUpSlow();
                expect(render().budget.timedOutBlocks).to.equal(1);
                state.msPerLine = 1;
                const next = render();
                expect(countHighlighted(next.out)).to.equal(1);
                expect(next.budget.refusedBlocks).to.equal(0);
            });

            it('defers only that block: the others of the page are highlighted as before', () => {
                const {render} = setUpSlow();
                const ordinary = block('js', lines(3, 'b'));
                render();
                render();
                const {out, spent} = render(slowBlock + ordinary);
                expect(countHighlighted(out)).to.equal(1);
                expect(out).to.include(slowBlock);
                expect(spent).to.equal(60);
            });
        });

        it('keeps trying a block that ran out of time after other blocks had spent the budget', () => {
            const clock: FakeClock = {now: 0, lineTimeLimits: []};
            const plugin = new SyntaxHighlightPlugin(() => fixedCostHighlighter(clock, 1));
            const html = block('js', lines(30, 'a')) + block('js', lines(30, 'b'));
            const first = new HighlightBudget(Infinity, Infinity, 50, () => clock.now);
            expect(countHighlighted(plugin.withBudget(first, () => plugin.postProcess(html)))).to.equal(1);
            const later = new HighlightBudget(Infinity, Infinity, 50, () => clock.now);
            expect(countHighlighted(plugin.withBudget(later, () => plugin.postProcess(html)))).to.equal(2);
        });

        it('counts only the time spent highlighting, not the time between blocks or renders', () => {
            const {clock, plugin, budget} = setUp(4);
            clock.now += 10_000;
            expect(countHighlighted(plugin.withBudget(budget, () => plugin.postProcess(block('js', 'a;'))))).to.equal(1);
            clock.now += 10_000;
            expect(countHighlighted(plugin.withBudget(budget, () => plugin.postProcess(block('js', 'b;'))))).to.equal(1);
            expect(budget.millisecondsLeft()).to.equal(BUDGET_MS - 8);
        });
    });

    describe('output size', () => {
        it('leaves a block plain whose highlighted HTML is over 24 times its source', () => {
            const code = 'x'.repeat(100);
            const html = block('js', code);
            const highlightedAs = (length: number) =>
                new SyntaxHighlightPlugin(() => ({
                    hasLanguage: () => true,
                    highlightBlock: () => doneBlock(`<pre class="shiki"><code>${'y'.repeat(length)}</code></pre>`)
                }));
            expect(highlightedAs(24 * 100 + 512 - 50).postProcess(html)).to.include('class="shiki');
            expect(highlightedAs(24 * 100 + 512).postProcess(html)).to.equal(html);
        });

        it('keeps a block of very short lines within the bound', () => {
            const plugin = new SyntaxHighlightPlugin();
            const out = withoutTimeLimit(plugin, () => plugin.postProcess(block('python', 'x\n'.repeat(1000))));
            expect(out).to.include('class="shiki');
            expect(out.length).to.be.at.most(24 * 2000 + 512);
        });
    });

    describe('Shiki, a line at a time', () => {
        const plugin = new SyntaxHighlightPlugin();
        const COMMENT_COLOR = '--shiki-light:#6A737D';
        const highlight = (html: string) => withoutTimeLimit(plugin, () => plugin.postProcess(html));

        it('carries the grammar state from one line to the next', () => {
            const out = highlight(block('js', '/* a\nconst b = 1;\n*/\nconst c = 2;\n'));
            const outLines = out.split('\n');
            expect(outLines[1]).to.include(COMMENT_COLOR);
            expect(outLines[1]).to.include('const b = 1;');
            expect(outLines[3]).to.not.include(COMMENT_COLOR);
            expect(outLines[3]).to.include('--shiki-light:#D73A49');
        });

        it('leaves a line of 400 characters or more untokenized', () => {
            const long = 'a + '.repeat(100);
            const out = highlight(block('js', `${long}\nconst x = 1;\n`));
            expect(out).to.include(`<span class="line">${long}</span>`);
            expect(out).to.include('--shiki-light:#D73A49');
        });
    });

    describe('loadSyntaxHighlighter', () => {
        it('resolves false for a language with no grammar', async () => {
            expect(await loadSyntaxHighlighter(['cobol'])).to.equal(false);
            expect(getSyntaxHighlighter()?.hasLanguage('cobol')).to.equal(false);
        });

        it('loads a grammar for every highlighted language', () => {
            const shiki = getSyntaxHighlighter();
            for (const lang of new Set(Object.values(HIGHLIGHT_LANGUAGES))) {
                expect(shiki?.hasLanguage(lang), `lang=${lang}`).to.equal(true);
            }
        });
    });

    describe('setCodeHighlightingEnabled', () => {
        afterEach(() => setCodeHighlightingEnabled(true));

        it('leaves every block plain, and finds none to highlight, while off', () => {
            const html = block('js', 'const a = 1;\n') + block('python', 'x = 1\n');
            setCodeHighlightingEnabled(false);
            expect(new SyntaxHighlightPlugin().postProcess(html)).to.equal(html);
            expect(containsHighlightableCode(html)).to.equal(false);
            expect(highlightableCodeIn(html).size).to.equal(0);
            setCodeHighlightingEnabled(true);
            const plugin = new SyntaxHighlightPlugin();
            expect(withoutTimeLimit(plugin, () => plugin.postProcess(html))).to.include('class="shiki');
        });
    });

    describe('containsHighlightableCode', () => {
        it('finds a block in a supported language', () => {
            expect(containsHighlightableCode(`<p>x</p>${block('cpp', 'int a;')}`)).to.equal(true);
        });

        it('ignores untagged, unsupported, oversized and element-holding blocks', () => {
            expect(containsHighlightableCode('<p>x</p><code>inline</code>')).to.equal(false);
            expect(containsHighlightableCode('<pre><code>plain</code></pre>')).to.equal(false);
            expect(containsHighlightableCode(block('cobol', 'x'))).to.equal(false);
            expect(containsHighlightableCode(block('js', 'x'.repeat(16 * 1024 + 1)))).to.equal(false);
            expect(containsHighlightableCode(block('js', '<b>x</b>'))).to.equal(false);
        });
    });

    describe('highlightableCodeIn', () => {
        it('gives the decoded sources of the highlightable blocks by language, in their order', () => {
            const html = [
                block('js', 'a &lt; b'),
                block('python', 'x = 1'),
                block('cobol', 'DISPLAY X'),
                '<pre><code>untagged</code></pre>',
                block('javascript', 'c &amp;&amp; d'),
                block('js', 'x'.repeat(16 * 1024 + 1))
            ].join('');
            expect([...highlightableCodeIn(html)]).to.deep.equal([
                ['javascript', ['a < b', 'c && d']],
                ['python', ['x = 1']]
            ]);
            expect(highlightableCodeIn('<p>no code</p>').size).to.equal(0);
        });
    });

    describe('full pipeline integration', () => {
        const baseOptions: RendererOptions = {
            baseUrl: 'https://hive.blog/',
            breaks: true,
            skipSanitization: false,
            allowInsecureScriptTags: false,
            addTargetBlankToLinks: true,
            addNofollowToLinks: true,
            cssClassForInternalLinks: 'hive-test',
            cssClassForExternalLinks: 'hive-test external',
            doNotShowImages: false,
            assetsWidth: 640,
            assetsHeight: 480,
            imageProxyFn: (url: string) => url,
            usertagUrlFn: (account: string) => `https://hive.blog/@${account}`,
            hashtagUrlFn: (hashtag: string) => `/trending/${hashtag}`,
            isLinkSafeFn: () => true,
            addExternalCssClassToMatchingLinksFn: () => false
        };
        const plugin = new SyntaxHighlightPlugin();
        const renderer = new DefaultRenderer({...baseOptions, plugins: [plugin]});
        const renderHighlighted = (body: string) => withoutTimeLimit(plugin, () => renderer.render(body));

        it('renders a fenced cpp block as highlighted', () => {
            const out = renderHighlighted('```cpp\nint main(){}\n```');
            expect(out).to.include('class="shiki');
            expect(out).to.include('github-light');
            expect(out).to.include('github-dark');
        });

        it('leaves an untagged fenced block as plain', () => {
            const out = renderer.render('```\nascii art\n```');
            expect(out).to.not.include('class="shiki');
            expect(out).to.include('<pre><code>ascii art\n</code></pre>');
        });

        it('leaves inline code as plain', () => {
            const out = renderer.render('hello `inline` world');
            expect(out).to.not.include('class="shiki');
            expect(out).to.include('<code>inline</code>');
        });

        it('strips bogus class values via the main sanitizer', () => {
            const out = renderer.render('<pre><code class="language-../etc/passwd">x</code></pre>');
            expect(out).to.not.include('language-..');
            expect(out).to.include('<pre><code>x</code></pre>');
        });

        it('keeps only a single language class on code', () => {
            const out = renderer.render('<pre><code class="language-js other">x</code></pre>');
            expect(out).to.not.include('class="shiki');
            expect(out).to.include('<pre><code>x</code></pre>');
        });

        it('strips on* event handlers attached to code blocks', () => {
            const out = renderer.render('<pre><code class="language-js" onclick="alert(1)">x</code></pre>');
            expect(out).to.not.match(/onclick/i);
            expect(out).to.not.include('alert(1)');
        });

        it('does not allow style attribute on code via main sanitizer', () => {
            const out = renderer.render('<pre><code class="language-js" style="color:red">x</code></pre>');
            expect(out).to.not.match(/<code[^>]*style=/);
            expect(out).to.not.include('color:red');
        });

        it('keeps every XSS payload inert inside a highlighted fence or a raw language block', function () {
            this.timeout(60000);
            const payloads = loadXssPayloads();
            expect(payloads.length).to.be.greaterThan(100);
            for (const payload of payloads) {
                for (const input of ['```html\n' + payload + '\n```', `<pre><code class="language-js">${payload}</code></pre>`]) {
                    const out = renderer.render(input);
                    expect(findActiveMarkup(out), `payload: ${payload}`).to.deep.equal([]);
                    expect(findUnexpectedMarkupInHighlightedBlocks(out), `payload: ${payload}\noutput: ${out}`).to.deep.equal([]);
                }
            }
        });

        const markupFence = '```html\n<img src=x onerror="alert(1)"><script>alert(1)</script>\n```';

        it('escapes markup written inside a highlighted fence', () => {
            const out = renderHighlighted(markupFence);
            expect(out).to.include('class="shiki');
            expect(out).to.not.match(/<img/i);
            expect(out).to.not.match(/<script/i);
        });

        it('escapes markup written inside a fence left plain once the render time is spent', () => {
            // A plugin of its own: the one above may have cached the block highlighted.
            const plainPlugin = new SyntaxHighlightPlugin();
            const plainRenderer = new DefaultRenderer({...baseOptions, plugins: [plainPlugin]});
            const out = plainPlugin.withBudget(new HighlightBudget(Infinity, Infinity, 0), () => plainRenderer.render(markupFence));
            expect(out).to.not.include('class="shiki');
            expect(out).to.include('&lt;img');
            expect(out).to.not.match(/<img/i);
            expect(out).to.not.match(/<script/i);
        });
    });
});
