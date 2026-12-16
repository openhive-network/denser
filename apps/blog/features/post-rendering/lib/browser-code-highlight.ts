import { createWebWorkerHighlighter, type WebWorkerHighlighter } from '@hive/renderer/src/browser';
import { cacheHighlightedCode, hasUncachedCode } from './renderer';

export { renderBody } from './render-body';
export { highlightCachedCodeBlocks } from './renderer';

/**
 * The time the highlight worker may spend on one code block: one that takes longer stays plain.
 * The worker is ended when a block's answer is late, so no block holds it, or the page, longer.
 */
const MAX_HIGHLIGHT_MILLISECONDS_PER_BLOCK = 1000;

/**
 * The time the worker spends highlighting on one page, over all of its bodies: the blocks left
 * once it is spent stay plain. The editor's preview highlights the author's own text again on
 * each keystroke, whatever the time its page has spent, and does not count to it.
 */
const MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE = 2000;

interface PageHighlightTime {
  pathname: string;
  spentMilliseconds: number;
}

let highlighter: WebWorkerHighlighter | undefined;
let page: PageHighlightTime | undefined;
let passes: Promise<unknown> = Promise.resolve();

function getPage(): PageHighlightTime {
  const { pathname } = window.location;
  if (page?.pathname !== pathname) page = { pathname, spentMilliseconds: 0 };
  return page;
}

async function highlightPass(html: string, preview: boolean, signal?: AbortSignal): Promise<boolean> {
  highlighter ??= createWebWorkerHighlighter();
  const worker = highlighter;
  const blockMilliseconds = MAX_HIGHLIGHT_MILLISECONDS_PER_BLOCK;
  if (preview) return cacheHighlightedCode(html, worker, { blockMilliseconds, signal });
  const passPage = getPage();
  const spentBefore = worker.spentMilliseconds;
  const spentInPass = () => worker.spentMilliseconds - spentBefore;
  try {
    return await cacheHighlightedCode(html, worker, {
      blockMilliseconds,
      millisecondsLeft: () => MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE - passPage.spentMilliseconds - spentInPass(),
      signal
    });
  } finally {
    passPage.spentMilliseconds += spentInPass();
  }
}

/**
 * Whether `html` from renderBody holds code blocks to highlight that highlightCode has not
 * highlighted, nor given up on: render again once highlightCode resolves true.
 */
export const awaitsCodeHighlight = (html: string): boolean => hasUncachedCode(html);

/**
 * Highlights the code blocks of `html` (from renderBody) that are not highlighted yet in a Web
 * Worker, never on the main thread, so that no block can hold the page: a block that outruns
 * MAX_HIGHLIGHT_MILLISECONDS_PER_BLOCK, also inside one regex search, ends the worker and stays
 * plain. The page's blocks share MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE; the editor's `preview` has
 * no page limit. Calls run one after the other; `signal` ends one's blocks still to highlight.
 * Resolves true when a block was highlighted: a render afterwards (renderBody,
 * highlightCachedCodeBlocks) serves it.
 */
export function highlightCode(html: string, { preview, signal }: { preview: boolean; signal?: AbortSignal }): Promise<boolean> {
  const pass = passes.then(() => highlightPass(html, preview, signal));
  passes = pass.catch(() => undefined);
  return pass;
}
