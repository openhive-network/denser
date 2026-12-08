import {expect} from 'chai';
import {JSDOM} from 'jsdom';
import 'mocha';
import {DefaultRenderer, type RendererOptions} from '../DefaultRenderer';
import {TablePlugin} from './TablePlugin';

const WRAPPER = '<div  style="overflow-x: auto; width: 100%; display: block;">';

const OPTIONS: RendererOptions = {
    baseUrl: 'https://hive.blog/',
    breaks: true,
    skipSanitization: false,
    allowInsecureScriptTags: false,
    addTargetBlankToLinks: true,
    cssClassForInternalLinks: 'link',
    cssClassForExternalLinks: 'link-external',
    addNofollowToLinks: true,
    doNotShowImages: false,
    assetsWidth: 640,
    assetsHeight: 480,
    imageProxyFn: (url: string) => url,
    usertagUrlFn: (account: string) => `/@${account}`,
    hashtagUrlFn: (hashtag: string) => `/trending/${hashtag}`,
    isLinkSafeFn: () => true,
    addExternalCssClassToMatchingLinksFn: () => false,
    plugins: [new TablePlugin()]
};

const GENERATED_BODY_COUNT = 300;

const render = (body: string): string => new DefaultRenderer(OPTIONS).render(body);

interface PlacedBody {
    container: Element;
    after: Element | null;
    wrappers: Element[];
}

/** Parses `html` the way a browser places a post body: inside a container, followed by the rest of the page. */
function placeInPage(html: string): PlacedBody {
    const {document} = new JSDOM(`<!DOCTYPE html><body><div id="body">${html}</div><footer id="after"></footer></body>`).window;
    const container = document.getElementById('body');
    if (!container) throw new Error('the container is missing');
    const wrappers = Array.from(container.querySelectorAll('div')).filter((div) => div.getAttribute('style')?.startsWith('overflow-x: auto'));
    return {container, after: document.getElementById('after'), wrappers};
}

/**
 * The body stays inside its container, the page after it stays its sibling, every top-level table
 * sits directly in a wrapper and every wrapper sits outside any table and holds a table. (A wrapper
 * may hold more: a browser splits `<table><table>` into sibling tables, and moves content written
 * in a table outside a cell to before the table.)
 */
function expectBalanced(html: string): PlacedBody {
    const placed = placeInPage(html);
    expect(placed.after?.parentElement?.tagName, html).to.equal('BODY');
    expect(placed.container.nextElementSibling, html).to.equal(placed.after);
    for (const wrapper of placed.wrappers) {
        expect(wrapper.parentElement?.closest('td, th, table'), html).to.equal(null);
        expect(Array.from(wrapper.children, (child) => child.tagName), html).to.include('TABLE');
    }
    const topLevelTables = Array.from(placed.container.querySelectorAll('table')).filter((table) => !table.parentElement?.closest('table'));
    for (const table of topLevelTables) expect(placed.wrappers.some((wrapper) => wrapper === table.parentElement), html).to.equal(true);
    return placed;
}

/** Deterministic PRNG (mulberry32), so a failing body can be reproduced from its seed. */
function randomFrom(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function generateHtmlTable(random: () => number, depth: number): string {
    const cell = (): string => (depth < 3 && random() < 0.4 ? generateHtmlTable(random, depth + 1) : `cell ${depth}`);
    const unclosed = random() < 0.1;
    return `<table><tr><td>${cell()}</td><td>${cell()}</td></tr>${unclosed ? '' : '</table>'}`;
}

const FRAGMENTS: ReadonlyArray<(random: () => number) => string> = [
    () => 'Some paragraph text.',
    () => '| a | b |\n|---|---|\n| 1 | 2 |',
    (random) => `| a | b |\n|---|---|\n| ${generateHtmlTable(random, 1)} | 2 |`,
    (random) => generateHtmlTable(random, 0),
    () => '</table>',
    () => '<table>',
    () => '<div>block</div>',
    () => '```\n<table><tr><td>code</td></tr></table>\n```',
    () => '`<table>` inline'
];

function generateBody(seed: number): string {
    const random = randomFrom(seed);
    const count = 1 + Math.floor(random() * 5);
    return Array.from({length: count}, () => FRAGMENTS[Math.floor(random() * FRAGMENTS.length)](random)).join('\n\n');
}

describe('TablePlugin', () => {
    const plugin = new TablePlugin();

    it('wraps a plain table exactly as before', () => {
        const table = '<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>';
        expect(plugin.postProcess(`<p>x</p>${table}<p>y</p>`)).to.equal(`<p>x</p>${WRAPPER}${table}</div><p>y</p>`);
    });

    it('wraps each of several top-level tables', () => {
        const table = '<table><tr><td>1</td></tr></table>';
        expect(plugin.postProcess(`${table}\n${table}`)).to.equal(`${WRAPPER}${table}</div>\n${WRAPPER}${table}</div>`);
    });

    it('wraps the outer table only when a table is nested in a cell', () => {
        const nested = '<table><tr><td><table><tr><td>inner</td></tr></table></td><td>after</td></tr></table>';
        expect(plugin.postProcess(nested)).to.equal(`${WRAPPER}${nested}</div>`);
    });

    it('leaves a table without an end tag and a stray end tag unwrapped', () => {
        expect(plugin.postProcess('</table><table><tr><td>x</td></tr>')).to.equal('</table><table><tr><td>x</td></tr>');
    });

    it('does not take a tag whose name starts with table for a table', () => {
        expect(plugin.postProcess('<tablet></tablet>')).to.equal('<tablet></tablet>');
    });

    it('keeps the page around a rendered markdown table whose cell holds an HTML table', () => {
        const html = render('| a | b |\n|---|---|\n| <table><tr><td>inner</td></tr></table> | y |\n\nAfter the table.');
        const {wrappers} = expectBalanced(html);
        expect(wrappers).to.have.length(1);
        expect(wrappers[0].querySelectorAll('table')).to.have.length(2);
    });

    it('keeps the page around a rendered hand-written nested HTML table', () => {
        const html = render('<table><tr><td><table><tr><td>inner</td></tr></table></td><td>outer</td></tr></table><p>After.</p>');
        const {wrappers} = expectBalanced(html);
        expect(wrappers).to.have.length(1);
    });

    // each body is rendered and parsed into a JSDOM page: a few ms apiece, many times that under load
    it('renders every generated body balanced, with each top-level table in a wrapper', () => {
        for (let seed = 1; seed <= GENERATED_BODY_COUNT; seed++) {
            const html = render(generateBody(seed));
            expectBalanced(html);
        }
    }).timeout(GENERATED_BODY_COUNT * 100);
});
