import type { Route } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor, expectVoteOperation } from '../support/fixture-auth/broadcast-interceptor';
import { HomePage } from '../support/pages/homePage';
import {
  VOTER,
  FIRST_POST_AUTHOR,
  FIRST_POST_PERMLINK,
  FULL_UPVOTE,
  gotoTrendingLoggedIn
} from '../support/postVotingContext';
import { TIMEOUTS } from '../support/constants';

/**
 * A feed card without votes has no voter list: a click on its count opens nothing and leaves nothing
 * behind, so the "no votes" tooltip keeps showing on hover, and once a vote makes the count 1 the
 * voter list opens on a click only.
 *
 * Fixtures: `postVoting_noVotes` (overlay of `postVoting`, first trending post without votes, from
 * `generate-voted-variants.mjs`). The voter list's `list_votes` read after the vote is answered here.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- postCardVotersNoVotes
 */

test.use({ fixtureTestName: 'postVoting_noVotes', authenticatedUser: {} });

const CLICKS_BEFORE_HOVER = 3;
const SELF_OPEN_WINDOW_MS = 1500;

const answerListVotes = async (route: Route) => {
  const body = route.request().postDataJSON();
  if (body?.method !== 'database_api.list_votes') return route.fallback();
  const vote = {
    author: FIRST_POST_AUTHOR,
    permlink: FIRST_POST_PERMLINK,
    voter: VOTER,
    rshares: 1000,
    vote_percent: FULL_UPVOTE,
    weight: 1,
    last_update: '2026-04-22T10:00:00',
    num_changes: 0
  };
  return route.fulfill({ json: { jsonrpc: '2.0', id: body.id, result: { votes: [vote] } } });
};

test('FEED-VOTERS-NONE-01 — clicks on a 0-vote count leave the tooltip working and a vote opens no list', async ({
  page
}) => {
  const homePage = new HomePage(page);
  const count = homePage.getFirstPostVotes;
  const tooltip = homePage.getFirstPostVotesTooltip;
  const voters = page.getByTestId('post-card-voters');
  const broadcast = await installBroadcastInterceptor(page);
  // Onto a nearby control that is no link, so no hover prefetches a page
  const moveAway = () => homePage.getFirstPostUpvoteButton.hover();

  await gotoTrendingLoggedIn(page);
  await expect(count).toHaveText('0');
  await expect(count).toHaveAttribute('aria-label', 'no votes');
  await expect(count).not.toHaveAttribute('aria-haspopup');

  for (let click = 0; click < CLICKS_BEFORE_HOVER; click++) {
    await count.click();
    await expect(voters).toHaveCount(0);
    await moveAway();
    await expect(tooltip).toHaveCount(0);
    await count.hover();
    await expect(tooltip).toHaveText('no votes', { timeout: TIMEOUTS.HYDRATION });
    await moveAway();
  }

  await homePage.getFirstPostUpvoteButton.click();
  await broadcast.waitForCount(1);
  expectVoteOperation(broadcast.calls[0], {
    voter: VOTER,
    author: FIRST_POST_AUTHOR,
    permlink: FIRST_POST_PERMLINK,
    weight: FULL_UPVOTE
  });
  await expect(count).toHaveText('1');
  await expect(count).toHaveAttribute('aria-label', '1 vote, show voters');

  await page.waitForTimeout(SELF_OPEN_WINDOW_MS);
  await expect(voters).toHaveCount(0);

  await page.route('**/*', answerListVotes);
  await count.click();
  await expect(voters.getByTestId('list-of-voters')).toContainText(VOTER);
});
