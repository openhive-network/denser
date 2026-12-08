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
