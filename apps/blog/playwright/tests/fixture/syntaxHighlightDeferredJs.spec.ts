import { test, expect } from '../support/fixture-proxy-test';
import { gotoLoggedIn } from '../support/postDisplayContext';
import { PostPage } from '../support/pages/postPage';
import {
  collectHighlightWorkerStarts,
  expectHighlighted,
  highlightedBlocks,
  longTasksSince,
  observeLongTasks,
  plainBlocks
} from '../support/syntaxHighlightContext';

/**
 * The browser highlights every code block the server left plain in its highlight worker, with no
 * long task on the main thread: also the many blocks of a grammar whose first use is costly (js),
 * and C++, whose grammar's first compile is the costliest.
 *
 * Fixtures: `syntaxHighlightDeferredJs` overlays `syntaxHighlightBudget`: gtg's HF28 post with
 * 40 one-line bash blocks (the server's page budget), then 38 multi-line js blocks, 5 python
 * blocks and a C++ block, all sent plain.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- syntaxHighlightDeferredJs
 */

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-28-jump-starter-kit';
const SERVER_HIGHLIGHTED_BLOCKS = 40;
const DEFERRED_JS_BLOCKS = 38;
const DEFERRED_PYTHON_BLOCKS = 5;
const DEFERRED_CPP_BLOCKS = 1;
const ALL_HIGHLIGHTED = SERVER_HIGHLIGHTED_BLOCKS + DEFERRED_JS_BLOCKS + DEFERRED_PYTHON_BLOCKS + DEFERRED_CPP_BLOCKS;
const MAX_LONG_TASK_MS = 100;

test.use({ fixtureTestName: 'syntaxHighlightDeferredJs', authenticatedUser: {} });

test('HL-BUDGET-02 — every deferred js, python and C++ block is highlighted in the browser without a long task', async ({
  page
}) => {
  const serverHtml = await (await page.request.get(POST_PATH)).text();
  expect(serverHtml.match(/<pre class=\\?"shiki /g) ?? []).toHaveLength(SERVER_HIGHLIGHTED_BLOCKS);

  await page.addInitScript(observeLongTasks);
  const highlightWorkerStarts = collectHighlightWorkerStarts(page);
  await gotoLoggedIn(page, POST_PATH);
  const body = new PostPage(page).articleBody;

  await expect(highlightedBlocks(body)).toHaveCount(ALL_HIGHLIGHTED, { timeout: 15_000 });
  await expectHighlighted(highlightedBlocks(body).filter({ hasText: 'class Service37 extends BaseService' }));
  await expectHighlighted(highlightedBlocks(body).filter({ hasText: 'class Loader4:' }));
  await expectHighlighted(highlightedBlocks(body).filter({ hasText: '#include <iostream>' }));
  await expect(plainBlocks(body)).toHaveCount(0);

  const starts = await highlightWorkerStarts();
  expect(starts, 'the page started the highlight worker').not.toEqual([]);
  const longTasks = await longTasksSince(page, Math.min(...starts));
  expect(longTasks.filter(({ duration }) => duration > MAX_LONG_TASK_MS)).toEqual([]);
});

type KeptWindow = Window & { keptParagraph?: Element; selectedText?: string };

/** Init script: once the server's HTML is parsed, keeps the body's first paragraph and selects its text. */
function selectFirstParagraph(): void {
  document.addEventListener('DOMContentLoaded', () => {
    const paragraph = document.querySelector('#articleBody p');
    if (!paragraph) return;
    const keptWindow = window as KeptWindow;
    keptWindow.keptParagraph = paragraph;
    window.getSelection()?.selectAllChildren(paragraph);
    keptWindow.selectedText = window.getSelection()?.toString();
  });
}

test('HL-BUDGET-03 — highlighting the deferred blocks keeps the rest of the body and the reader selection', async ({
  page
}) => {
  await page.addInitScript(selectFirstParagraph);
  await gotoLoggedIn(page, POST_PATH);
  const body = new PostPage(page).articleBody;
  await expect(highlightedBlocks(body)).toHaveCount(ALL_HIGHLIGHTED, { timeout: 15_000 });

  const kept = await page.evaluate(() => {
    const { keptParagraph, selectedText } = window as KeptWindow;
    return {
      selectedText,
      sameParagraph: Boolean(keptParagraph?.isConnected) && keptParagraph === document.querySelector('#articleBody p'),
      selection: window.getSelection()?.toString()
    };
  });
  expect(kept.selectedText, 'the text selected before highlighting').toBeTruthy();
  expect(kept.sameParagraph, 'the paragraph is the node the server rendered').toBe(true);
  expect(kept.selection).toBe(kept.selectedText);
});

type FramesWindow = Window & { highlightedPerFrame?: number[] };

/** Records, every animation frame the body of the page at `path` is shown in, how many of its blocks are highlighted. */
function sampleHighlightedPerFrame(path: string): void {
  const samples: number[] = [];
  (window as FramesWindow).highlightedPerFrame = samples;
  const sample = () => {
    const body = window.location.pathname === path ? document.querySelector('#articleBody') : null;
    if (body) samples.push(body.querySelectorAll('pre.shiki').length);
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

test('HL-BUDGET-04 — going back to the post shows its blocks highlighted from its first frame', async ({ page }) => {
  const allHighlighted = ALL_HIGHLIGHTED;
  await gotoLoggedIn(page, POST_PATH);
  const body = new PostPage(page).articleBody;
  await expect(highlightedBlocks(body)).toHaveCount(allHighlighted, { timeout: 15_000 });

  await page.evaluate(() => {
    // A soft navigation: the page's JavaScript, the cache of highlighted blocks with it, stays.
    (window as Window & { next?: { router?: { push: (href: string) => void } } }).next?.router?.push(
      '/tos.html'
    );
  });
  await expect(page).toHaveURL(/\/tos\.html$/, { timeout: 15_000 });
  await expect(highlightedBlocks(body)).toHaveCount(0);
  await page.evaluate(sampleHighlightedPerFrame, POST_PATH);
  await page.evaluate(() => window.history.back());
  await expect(highlightedBlocks(body)).toHaveCount(allHighlighted, { timeout: 15_000 });

  const frames = await page.evaluate(() => (window as FramesWindow).highlightedPerFrame ?? []);
  expect(frames.length, 'frames sampled with the body shown').toBeGreaterThan(0);
  expect(Math.min(...frames)).toBe(allHighlighted);
});
