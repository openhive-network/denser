import {Worker} from 'node:worker_threads';
import {expect} from 'chai';
import 'mocha';
import {DefaultRenderer} from '../../DefaultRenderer';
import {SyntaxHighlightPlugin} from '../SyntaxHighlightPlugin';
import {type Clock, HighlightBudget} from './HighlightBudget';
import {startTestHighlightThread} from './startTestHighlightThread';
import {HIGHLIGHT_LANGUAGES} from './SyntaxHighlightLanguages';
import {type StartHighlightThread, ThreadHighlighter} from './ThreadHighlighter';

/**
 * Lines whose tokenization by the precompiled grammars takes exponential time in their length:
 * a single regex search, which no time check between searches can interrupt, runs for minutes.
 */
const STALLING_LINES: Record<string, string> = {
    // struct_variable_types_fields_multi: each `chan <-` splits two ways between repetitions.
    go: `struct{a ${'chan <- '.repeat(16)}!`,
    // selector-innards: each `\a` is a hex escape or an escaped character.
    css: `[ ${'\\a'.repeat(30)}!`
};

/** The server's page budget (render-discussion-bodies), and what stopping a thread may add to it. */
const PAGE_BLOCKS = 40;
const PAGE_UTF8_BYTES = 128 * 1024;
const PAGE_MILLISECONDS = 200;
const STOP_OVERHEAD_MILLISECONDS = 300;

/** ThreadHighlighter's MAX_STOPS_PER_WINDOW and STOP_WINDOW_MILLISECONDS. */
const MAX_STOPS_PER_WINDOW = 4;
const STOP_WINDOW_MILLISECONDS = 60 * 1000;

const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\`\n`;
const countHighlighted = (html: string) => (html.match(/<pre class="shiki/g) ?? []).length;
const ORDINARY_CODE = fence('go', 'package main\n\nfunc main() {\n\tprintln("hi")\n}') + fence('css', 'a { color: red; }') + fence('js', 'const a = 1;');

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > deadline) throw new Error('timed out waiting');
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

const makeRenderer = (plugin: SyntaxHighlightPlugin) =>
    new DefaultRenderer({
        baseUrl: 'https://hive.blog/',
        breaks: true,
        skipSanitization: false,
        allowInsecureScriptTags: false,
        addTargetBlankToLinks: true,
        addNofollowToLinks: true,
        cssClassForInternalLinks: '',
        cssClassForExternalLinks: '',
        doNotShowImages: false,
        assetsWidth: 640,
        assetsHeight: 480,
        imageProxyFn: (url: string) => url,
        usertagUrlFn: (account: string) => `/@${account}`,
        hashtagUrlFn: (hashtag: string) => `/trending/${hashtag}`,
        isLinkSafeFn: () => true,
        addExternalCssClassToMatchingLinksFn: () => false,
        plugins: [plugin]
    });

/** A highlighter on `startThread`, and a page render with it as the post page's server render does: one budget for the page. */
function makePage(startThread: StartHighlightThread = startTestHighlightThread, clock?: Clock) {
    const highlighter = new ThreadHighlighter(startThread, clock);
    const plugin = new SyntaxHighlightPlugin(() => highlighter);
    const renderer = makeRenderer(plugin);
    const renderPage = (body: string) => {
        const budget = new HighlightBudget(PAGE_BLOCKS, PAGE_UTF8_BYTES, PAGE_MILLISECONDS);
        const startedAt = performance.now();
        const html = plugin.withBudget(budget, () => renderer.render(body));
        return {html, budget, milliseconds: performance.now() - startedAt};
    };
    return {highlighter, renderPage};
}

/** `startThread` counting the threads it starts; the first `exiting` of them exit at once, before they load a grammar. */
function countingStarts(exiting = 0) {
    let started = 0;
    const startThread: StartHighlightThread = (data, transferList) =>
        started++ < exiting ? new Worker('process.exit(1)', {eval: true}) : startTestHighlightThread(data, transferList);
    return {startThread, started: () => started};
}

describe('ThreadHighlighter', () => {
    let now = 0;
    const {highlighter, renderPage} = makePage(startTestHighlightThread, () => now);
    const allLoaded = () => Object.values(HIGHLIGHT_LANGUAGES).every((lang) => highlighter.hasLanguage(lang));

    before(async function () {
        this.timeout(60000);
        expect(await highlighter.load(Object.values(HIGHLIGHT_LANGUAGES))).to.equal(true);
    });

    beforeEach(async function () {
        this.timeout(60000);
        // A fresh stop window for each test.
        now += STOP_WINDOW_MILLISECONDS;
        await waitFor(allLoaded, 55000);
    });

    for (const [lang, line] of Object.entries(STALLING_LINES)) {
        it(`renders a body whose ${lang} block stalls the grammar within the page budget, the block plain`, function () {
            this.timeout(5000);
            const {html, budget, milliseconds} = renderPage(`A post.\n\n${fence(lang, line)}`);
            expect(milliseconds).to.be.below(PAGE_MILLISECONDS + STOP_OVERHEAD_MILLISECONDS);
            expect(html).to.include(`<pre><code class="language-${lang}">`);
            expect(html).to.not.include('class="shiki');
            expect(budget.timedOutBlocks).to.equal(1);
        });
    }

    it('stops one thread for a body of many stalling lines, and highlights ordinary code right after, or defers it', function () {
        this.timeout(5000);
        const stalling = Array.from({length: PAGE_BLOCKS}, (_, i) => fence('go', `${STALLING_LINES.go}${'x'.repeat(i + 2)}`)).join('');
        const first = renderPage(stalling);
        expect(first.milliseconds).to.be.below(PAGE_MILLISECONDS + STOP_OVERHEAD_MILLISECONDS);
        expect(first.budget.timedOutBlocks).to.equal(1);
        expect(first.budget.refusedBlocks).to.equal(PAGE_BLOCKS - 1);
        const {html, budget} = renderPage(ORDINARY_CODE);
        const highlighted = countHighlighted(html);
        expect(highlighted + budget.refusedBlocks).to.equal(3);
        expect(budget.timedOutBlocks).to.equal(0);
    });

    it('tells a language warm once its thread has tokenized a line in it', async function () {
        this.timeout(60000);
        const fresh = new ThreadHighlighter(startTestHighlightThread);
        expect(await fresh.load(['go', 'css'])).to.equal(true);
        expect(fresh.isWarm('go')).to.equal(false);
        const block = fresh.highlightBlock('package main\nfunc main() {}', 'go');
        block.tokenizeNextLine(100);
        expect(fresh.isWarm('go')).to.equal(true);
        expect(fresh.isWarm('css')).to.equal(false);
    });

    it('hands over to a standby thread that has loaded the grammars, which highlights ordinary code at once', async function () {
        this.timeout(60000);
        // Let the standby started by the earlier stops load.
        await new Promise((resolve) => setTimeout(resolve, 3000));
        expect(renderPage(fence('css', `${STALLING_LINES.css}y`)).budget.timedOutBlocks).to.equal(1);
        expect(allLoaded()).to.equal(true);
        expect(countHighlighted(renderPage(ORDINARY_CODE).html)).to.equal(3);
    });

    it('leaves a block stalling the grammar plain on every later render once stopped, at most twice, taking no time, refused', async function () {
        this.timeout(60000);
        const body = fence('css', `${STALLING_LINES.css}x`);
        // Stopped on a thread that has highlighted no CSS yet (cold), the block is tried once more.
        let stops = 0;
        for (let render = 0; render < 3; render++) {
            await waitFor(allLoaded, 55000);
            stops += renderPage(body).budget.timedOutBlocks;
        }
        expect(stops).to.be.within(1, 2);
        const {html, budget} = renderPage(body);
        expect(html).to.not.include('class="shiki');
        expect(budget.timedOutBlocks).to.equal(0);
        expect(budget.refusedBlocks).to.equal(1);
        expect(budget.millisecondsLeft()).to.equal(PAGE_MILLISECONDS);
    });

    it(`stops at most ${MAX_STOPS_PER_WINDOW} threads in a window, then leaves blocks to the browser without stopping one`, async function () {
        this.timeout(120000);
        let clock = 0;
        const {startThread, started} = countingStarts();
        const page = makePage(startThread, () => clock);
        expect(await page.highlighter.load(['go'])).to.equal(true);
        for (let stop = 0; stop < MAX_STOPS_PER_WINDOW; stop++) {
            await waitFor(() => page.highlighter.hasLanguage('go'), 55000);
            expect(page.renderPage(fence('go', `${STALLING_LINES.go}${'z'.repeat(stop + 1)}`)).budget.timedOutBlocks).to.equal(1);
        }
        // Give the last standby time to load: the limit, not loading, keeps the highlighter off.
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const startedBefore = started();
        expect(page.highlighter.hasLanguage('go')).to.equal(false);
        const {budget, milliseconds} = page.renderPage(fence('go', `${STALLING_LINES.go}!`) + fence('go', 'package main'));
        expect(milliseconds).to.be.below(STOP_OVERHEAD_MILLISECONDS);
        expect(budget.timedOutBlocks).to.equal(0);
        expect(budget.refusedBlocks).to.equal(2);
        expect(started()).to.equal(startedBefore);
        clock += STOP_WINDOW_MILLISECONDS;
        await waitFor(() => page.highlighter.hasLanguage('go'), 55000);
        expect(countHighlighted(page.renderPage(fence('go', 'package main')).html)).to.equal(1);
    });

    it('replaces threads that exit before they load a grammar, and the replacement highlights', async function () {
        this.timeout(60000);
        // Both first threads, then the replacement for the one highlighting.
        const {startThread, started} = countingStarts(3);
        const page = makePage(startThread);
        expect(await page.highlighter.load(['go'])).to.equal(false);
        await waitFor(() => page.highlighter.hasLanguage('go'), 55000);
        expect(started()).to.be.at.least(4);
        expect(countHighlighted(page.renderPage(fence('go', 'package main')).html)).to.equal(1);
    });
});
