import { test, expect } from '../support/fixture-proxy-test';
import { gotoLoggedIn } from '../support/postDisplayContext';
import { PostPage } from '../support/pages/postPage';
import { expectHighlighted, highlightedBlocks, plainBlocks } from '../support/syntaxHighlightContext';

/**
 * Code highlighting has a budget per page: the server highlights at most 40 blocks of a page and
 * sends the rest plain; the browser highlights those within its own time budget, keeping the
 * blocks the server highlighted, and without a long task on the main thread.
 *
 * Fixtures: `syntaxHighlightBudget` overlays `communityModeratePostFeed` (logged in as
 * guest4test): gtg's HF28 post, its 16 bash/ini blocks followed by 30 one-line python blocks and
 * a 15 KiB block of dense js. The server highlights the 16 and the first 24 python blocks.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- syntaxHighlightBudget
 */

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-28-jump-starter-kit';
const SERVER_HIGHLIGHTED_BLOCKS = 40;
const DEFERRED_PYTHON_BLOCKS = 6;
const HEAVY_BLOCK_TEXT = 'a=b+c*d-e/f%g&h|i^j<<k>>l;';
const MAX_LONG_TASK_MS = 100;

interface HighlightTiming {
  longTasks: { startTime: number; duration: number }[];
  highlightedAt?: number;
}

type TimedWindow = Window & { hlTiming?: HighlightTiming };

/**
 * Records the page's long tasks, and the time the first block the server left plain turns
 * highlighted: inside the task that highlighted it.
 */
function observeHighlightTiming(serverHighlighted: number): void {
  const timing: HighlightTiming = { longTasks: [] };
  (window as TimedWindow).hlTiming = timing;
  new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) timing.longTasks.push({ startTime, duration });
  }).observe({ type: 'longtask', buffered: true });
  const mutations = new MutationObserver(() => {
    const highlighted = document.querySelector('#articleBody')?.querySelectorAll('pre.shiki').length ?? 0;
    if (highlighted <= serverHighlighted) return;
    timing.highlightedAt = performance.now();
    mutations.disconnect();
  });
  mutations.observe(document, { childList: true, subtree: true });
}

test.use({ fixtureTestName: 'syntaxHighlightBudget', authenticatedUser: {} });

test.describe('Syntax highlighting budget of a post page', () => {
  test('HL-BUDGET-01 — blocks the server left plain are highlighted in the browser without a long task', async ({
    page
  }) => {
    const serverHtml = await (await page.request.get(POST_PATH)).text();
    expect(serverHtml.match(/<pre class=\\?"shiki /g) ?? []).toHaveLength(SERVER_HIGHLIGHTED_BLOCKS);

    await page.addInitScript(observeHighlightTiming, SERVER_HIGHLIGHTED_BLOCKS);
    await gotoLoggedIn(page, POST_PATH);
    const body = new PostPage(page).articleBody;

    await expect
      .poll(() => highlightedBlocks(body).count())
      .toBeGreaterThan(SERVER_HIGHLIGHTED_BLOCKS);
    expect(await highlightedBlocks(body).count()).toBeLessThanOrEqual(
      SERVER_HIGHLIGHTED_BLOCKS + DEFERRED_PYTHON_BLOCKS
    );
    await expectHighlighted(highlightedBlocks(body).first());
    await expectHighlighted(highlightedBlocks(body).last());
    // Over 24 times its size highlighted, the dense block stays plain whatever the time left.
    await expect(plainBlocks(body).filter({ hasText: HEAVY_BLOCK_TEXT })).toHaveCount(1);

    const timing = await page.evaluate(() => (window as TimedWindow).hlTiming);
    const highlightedAt = timing?.highlightedAt;
    expect(highlightedAt, 'the time the browser highlighted a deferred block').toBeDefined();
    const highlightingTasks = (timing?.longTasks ?? []).filter(
      ({ startTime, duration }) =>
        highlightedAt !== undefined && startTime <= highlightedAt && highlightedAt <= startTime + duration
    );
    expect(highlightingTasks.filter(({ duration }) => duration > MAX_LONG_TASK_MS)).toEqual([]);
  });
});
