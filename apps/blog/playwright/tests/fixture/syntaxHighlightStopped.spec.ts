import type { Page } from '@playwright/test';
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
 * A body whose code the server had to stop highlighting (a line that stalls the grammar's regexes)
 * is left to the browser: its highlight worker highlights the ordinary blocks the server sent
 * plain, and ends itself on the stalling block, which stays plain, with no long task on the main
 * thread. Once the server has cached the stalling block plain, later renders take no time on it
 * and still leave the body's plain blocks to the browser.
 *
 * Fixtures: `syntaxHighlightStopped` overlays `syntaxHighlightBudget`: gtg's HF28 post with a Go
 * block whose one line stalls the grammar, then an ordinary ts and an ordinary js block.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- syntaxHighlightStopped
 */

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-28-jump-starter-kit';
const STALLING_GO_TEXT = 'struct{a chan <- chan <-';
const TS_TEXT = 'export async function requestSignBuffer';
const JS_TEXT = 'const signature = await requestSignBuffer';
const MAX_LONG_TASK_MS = 100;
/** Server renders enough for the stalling block to be cached plain: one stop on a cold thread is tried again. */
const RENDERS_TO_CACHE_STOPPED = 3;

test.use({ fixtureTestName: 'syntaxHighlightStopped', authenticatedUser: {} });

/** Opens the post and expects the browser to highlight its ts and js blocks, the Go block plain, with no long task. */
async function expectBrowserHighlightsAroundStall(page: Page): Promise<void> {
  await page.addInitScript(observeLongTasks);
  const highlightWorkerStarts = collectHighlightWorkerStarts(page);
  await gotoLoggedIn(page, POST_PATH);
  const body = new PostPage(page).articleBody;

  await expect(highlightedBlocks(body)).toHaveCount(2, { timeout: 15_000 });
  await expectHighlighted(highlightedBlocks(body).filter({ hasText: TS_TEXT }));
  await expectHighlighted(highlightedBlocks(body).filter({ hasText: JS_TEXT }));
  await expect(plainBlocks(body)).toHaveCount(1);
  await expect(plainBlocks(body)).toContainText(STALLING_GO_TEXT);

  const starts = await highlightWorkerStarts();
  expect(starts, 'the page started the highlight worker').not.toEqual([]);
  const longTasks = await longTasksSince(page, Math.min(...starts));
  expect(longTasks.filter(({ duration }) => duration > MAX_LONG_TASK_MS)).toEqual([]);
}

test('HL-STOP-01 — the browser highlights the blocks of a body whose server highlighting was stopped', async ({
  page
}) => {
  const serverHtml = await (await page.request.get(POST_PATH)).text();
  expect(serverHtml).toContain('language-go');

  await expectBrowserHighlightsAroundStall(page);
});

test('HL-STOP-02 — a body whose stalling block the server cached plain is still left to the browser', async ({
  page
}) => {
  for (let render = 0; render < RENDERS_TO_CACHE_STOPPED; render++) {
    const serverHtml = await (await page.request.get(POST_PATH)).text();
    expect(serverHtml).toContain('language-go');
  }

  await expectBrowserHighlightsAroundStall(page);
});
