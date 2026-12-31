import { test, expect } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';
import { POST_AUTHOR, POST_PATH, POST_PERMLINK } from '../support/commentingContext';
import { readFirstCommentIdent } from '../support/commentVotingContext';

/**
 * Comment sort options (§5 CMT-08, CMT-11, CMT-12).
 *
 * Pure client-side sort by query param `?sort=trending|new|votes`. The
 * `comments-section` reads `searchParams.sort` and feeds it into the
 * shared `sorter` (apps/blog/lib/sorter.ts). No broadcast.
 *
 * To crawlers a sorted URL is a duplicate: its metadata says noindex (CMT-11).
 *
 * Reuses the `commenting/` base fixture — no overlay needed.
 */

// `authenticatedUser: {}` matches the observer baked into the recorded
// fixtures (`commenting/` was recorded against the seeded user so SSR
// requests carry observer=guest4test). Without it the param hash on
// bridge.get_post / get_discussion / get_community shifts and replay
// misses.
test.use({ fixtureTestName: 'commenting', authenticatedUser: {} });

test.describe('Comment sort options (§5)', () => {
  test('CMT-08: sort=new reorders the comment list', async ({ page }) => {
    const postPage = new PostPage(page);

    // Default sort (trending → highest payout first).
    await page.goto(POST_PATH, { waitUntil: 'domcontentloaded' });
    const trendingFirst = await readFirstCommentIdent(postPage);
    expect(trendingFirst).toEqual({
      author: 'sicarius',
      permlink: 're-gtg-qux0er'
    });

    // Navigate to ?sort=new — the most recent top-level comment should
    // surface to the top.
    await page.goto(`${POST_PATH}?sort=new`, { waitUntil: 'domcontentloaded' });
    const newFirst = await readFirstCommentIdent(postPage);
    expect(newFirst).toEqual({
      author: 'intoy.bugoy',
      permlink: 're-gtg-qy7ta5'
    });
    expect(newFirst).not.toEqual(trendingFirst);
  });

  // Each `?sort=` value is one more URL of the same thread to a crawler, an empty or repeated one too.
  test('CMT-11: a sorted post URL is noindex with the unsorted canonical', async ({ page }) => {
    const robots = page.locator('head meta[name="robots"]');
    const canonical = page.locator('head link[rel="canonical"]');

    await page.goto(POST_PATH, { waitUntil: 'domcontentloaded' });
    await expect(robots).toHaveAttribute('content', 'index, follow');
    const unsortedCanonical = await canonical.getAttribute('href');
    expect(unsortedCanonical).toMatch(new RegExp(`/@${POST_AUTHOR}/${POST_PERMLINK}$`));

    for (const query of ['?sort=votes', '?sort=new&sort=votes', '?sort=', '?sort=unknown']) {
      await page.goto(`${POST_PATH}${query}`, { waitUntil: 'domcontentloaded' });
      await expect(robots, query).toHaveAttribute('content', 'noindex, follow');
      await expect(canonical, query).toHaveAttribute('href', unsortedCanonical ?? '');
    }
  });

  test('CMT-12: the sort control reorders the comments and sets the URL', async ({ page }) => {
    const postPage = new PostPage(page);
    await page.goto(POST_PATH, { waitUntil: 'domcontentloaded' });
    await expect(postPage.commentListItems.first()).toContainText('sicarius');

    await postPage.getCommentFilter.click();
    await postPage.getCommentFilterList.getByRole('option', { name: 'Age' }).click();

    await expect(page).toHaveURL(/\?sort=new#comments$/);
    await expect
      .poll(() => readFirstCommentIdent(postPage))
      .toEqual({ author: 'intoy.bugoy', permlink: 're-gtg-qy7ta5' });
  });
});
