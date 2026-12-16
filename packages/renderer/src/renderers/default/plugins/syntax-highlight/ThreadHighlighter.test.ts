import {expect} from 'chai';
import 'mocha';
import {DefaultRenderer} from '../../DefaultRenderer';
import {SyntaxHighlightPlugin} from '../SyntaxHighlightPlugin';
import {HighlightBudget} from './HighlightBudget';
import {startTestHighlightThread} from './startTestHighlightThread';
import {HIGHLIGHT_LANGUAGES} from './SyntaxHighlightLanguages';
import {ThreadHighlighter} from './ThreadHighlighter';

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

const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\`\n`;

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > deadline) throw new Error('timed out waiting');
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

describe('ThreadHighlighter', () => {
    const highlighter = new ThreadHighlighter(startTestHighlightThread);
    const plugin = new SyntaxHighlightPlugin(() => highlighter);
    const renderer = new DefaultRenderer({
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
    const allLoaded = () => Object.values(HIGHLIGHT_LANGUAGES).every((lang) => highlighter.hasLanguage(lang));

    /** Renders `body` as the post page's server render does: one budget for the page. */
    const renderPage = (body: string) => {
        const budget = new HighlightBudget(PAGE_BLOCKS, PAGE_UTF8_BYTES, PAGE_MILLISECONDS);
        const startedAt = performance.now();
        const html = plugin.withBudget(budget, () => renderer.render(body));
        return {html, budget, milliseconds: performance.now() - startedAt};
    };

    before(async function () {
        this.timeout(60000);
        expect(await highlighter.load(Object.values(HIGHLIGHT_LANGUAGES))).to.equal(true);
    });

    beforeEach(async function () {
        this.timeout(60000);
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

    it('starts another thread after stopping one, which highlights ordinary code again', async function () {
        this.timeout(60000);
        // Another line than the first test's, which the plugin has cached plain.
        expect(renderPage(fence('go', `${STALLING_LINES.go}x`)).budget.timedOutBlocks).to.equal(1);
        expect(allLoaded()).to.equal(false);
        await waitFor(allLoaded, 55000);
        const {html} = renderPage(fence('go', 'package main\n\nfunc main() {\n\tprintln("hi")\n}') + fence('css', 'a { color: red; }'));
        expect(html.match(/<pre class="shiki/g)).to.have.length(2);
    });

    it('leaves a block stalling the grammar plain on every later render, taking no time', function () {
        this.timeout(5000);
        const body = fence('css', `${STALLING_LINES.css}x`);
        renderPage(body);
        const {html, budget} = renderPage(body);
        expect(html).to.not.include('class="shiki');
        expect(budget.timedOutBlocks).to.equal(0);
        expect(budget.millisecondsLeft()).to.equal(PAGE_MILLISECONDS);
    });
});
