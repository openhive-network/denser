import type { Route } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { TIMEOUTS } from '../support/constants';
import { tapUntilOpen } from '../support/uiPrimitives';

/**
 * A tap on a feed card's vote count opens the voter list, as in comments and the post footer, and
 * the count tooltip (which only repeats the number) does not flash. Mouse hover still shows the
 * tooltip (ANON-HOME-14).
 *
 * Fixtures: reuses `homeMainPage`, which does not record the voter list, so its `list_votes` read
 * is answered here with one vote.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- postCardVotersTouch
 */

test.use({
  fixtureTestName: 'homeMainPage',
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 }
});
test.skip(isRecordMode, 'replay-only: shares the homeMainPage recording');

const VOTER = 'touch-voter';
const TOOLTIP_FLASH_WINDOW_MS = 1500;

const answerListVotes = async (route: Route) => {
  const body = route.request().postDataJSON();
  if (body?.method !== 'database_api.list_votes') return route.fallback();
  const [author, permlink] = body.params.start;
  const vote = {
    author,
    permlink,
    voter: VOTER,
    rshares: 1000,
    vote_percent: 10000,
    weight: 1,
    last_update: '2024-01-01T00:00:00',
    num_changes: 0
  };
  return route.fulfill({ json: { jsonrpc: '2.0', id: body.id, result: { votes: [vote] } } });
};

declare global {
  interface Window {
    __tooltipShown?: boolean;
  }
}

/** Records whether the count tooltip is ever mounted, however briefly. */
const watchTooltip = () => {
  window.__tooltipShown = false;
  new MutationObserver(() => {
    if (document.querySelector('[data-testid="post-card-votes-tooltip"]')) window.__tooltipShown = true;
  }).observe(document.body, { childList: true, subtree: true });
};

test('FEED-VOTERS-TOUCH-01 — tapping a card vote count opens the voter list until a tap outside', async ({
  page
}) => {
  const homePage = new HomePage(page);
  const voters = page.getByTestId('post-card-voters');
  await page.route('**/*', answerListVotes);

  await page.goto('/trending');
  await expect(homePage.getMainTimeLineOfPosts.first()).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  const votes = await homePage.getFirstPostVotes.textContent();
  await expect(homePage.getFirstPostVotes).toHaveAttribute('aria-label', `${votes} votes, show voters`);

  await page.evaluate(watchTooltip);
  await tapUntilOpen(homePage.getFirstPostVotes, voters);

  await expect(voters.getByTestId('list-of-voters')).toContainText(VOTER);
  await page.waitForTimeout(TOOLTIP_FLASH_WINDOW_MS);
  await expect(voters).toBeVisible();
  await expect(homePage.getFirstPostVotesTooltip).toHaveCount(0);
  expect(await page.evaluate(() => window.__tooltipShown), 'the count tooltip never showed').toBe(false);

  await page.touchscreen.tap(5, 400);
  await expect(voters).toBeHidden();
  expect(await page.evaluate(() => window.__tooltipShown), 'the count tooltip never showed').toBe(false);
});
