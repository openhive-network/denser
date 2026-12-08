import { test, expect } from '../support/fixture-proxy-test';
import { CHUNK_MARKERS } from '../support/initialChunks';
import { gotoLoggedIn } from '../support/postDisplayContext';
import { PostPage } from '../support/pages/postPage';
import {
  collectScriptsContaining,
  expectHighlighted,
  highlightedBlocks,
  longTasksSinceScripts,
  observeLongTasks,
  plainBlocks
} from '../support/syntaxHighlightContext';

/**
 * The browser highlights every code block the server left plain once its grammar has loaded, in
 * as many tasks as that takes, none of them long: also the many blocks of a grammar whose first
 * use costs more than one task's highlighting time (js). C++ stays plain.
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
const MAX_LONG_TASK_MS = 100;

test.use({ fixtureTestName: 'syntaxHighlightDeferredJs', authenticatedUser: {} });

test('HL-BUDGET-02 — every deferred js and python block is highlighted in the browser without a long task', async ({
  page
}) => {
  const serverHtml = await (await page.request.get(POST_PATH)).text();
  expect(serverHtml.match(/<pre class=\\?"shiki /g) ?? []).toHaveLength(SERVER_HIGHLIGHTED_BLOCKS);

  await page.addInitScript(observeLongTasks);
  const shikiScripts = collectScriptsContaining(page, CHUNK_MARKERS.shiki);
  await gotoLoggedIn(page, POST_PATH);
  const body = new PostPage(page).articleBody;

  await expect(highlightedBlocks(body)).toHaveCount(
    SERVER_HIGHLIGHTED_BLOCKS + DEFERRED_JS_BLOCKS + DEFERRED_PYTHON_BLOCKS,
    { timeout: 15_000 }
  );
  await expectHighlighted(highlightedBlocks(body).filter({ hasText: 'class Service37 extends BaseService' }));
  await expectHighlighted(highlightedBlocks(body).filter({ hasText: 'class Loader4:' }));
  await expect(plainBlocks(body)).toHaveCount(1);
  await expect(plainBlocks(body)).toContainText('#include <iostream>');

  const scriptUrls = await shikiScripts();
  expect(scriptUrls, 'the page loaded Shiki').not.toEqual([]);
  const longTasks = await longTasksSinceScripts(page, scriptUrls);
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
  await expect(highlightedBlocks(body)).toHaveCount(
    SERVER_HIGHLIGHTED_BLOCKS + DEFERRED_JS_BLOCKS + DEFERRED_PYTHON_BLOCKS,
    { timeout: 15_000 }
  );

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
  const allHighlighted = SERVER_HIGHLIGHTED_BLOCKS + DEFERRED_JS_BLOCKS + DEFERRED_PYTHON_BLOCKS;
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
