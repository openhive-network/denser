import { test, expect } from '../support/fixture-proxy-test';
import { CommunitiesPage } from '../support/pages/communitiesPage';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { COMMUNITY_NAME, COMMUNITY_TAG, SUBSCRIBER, gotoCommunityLoggedIn } from '../support/communityContext';
import { MOBILE_VIEWPORT } from '../support/layoutShift';

/**
 * §10 — COM-14 — On a phone, tapping New post in a community anyone may post in (type 1) opens the
 * editor with the community preselected and stored as the draft's category. The control is one
 * link: nested in a button, browsers disagree on whether a tap follows it.
 *
 * Re-uses the `communityNewPostNonSubscribed` fixture set (COM-07).
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- communityNewPostTouch.spec
 */

test.use({
  fixtureTestName: 'communityNewPostNonSubscribed',
  authenticatedUser: {},
  hasTouch: true,
  isMobile: true,
  viewport: MOBILE_VIEWPORT
});

test('COM-14 — Tapping New post on a phone opens the editor for the community', async ({ page }) => {
  await gotoCommunityLoggedIn(page, COMMUNITY_TAG);

  const community = new CommunitiesPage(page);
  await expect(community.communityNewPostButtonMobilePage).toBeVisible();
  await expect(community.communitySimpleDescription.locator('button a, a button')).toHaveCount(0);

  await community.communityNewPostButtonMobilePage.tap();
  await page.waitForURL(new RegExp(`/submit\\.html\\?category=${COMMUNITY_TAG}$`));

  await expect(new PostEditorPage(page).getPostingToListTrigger).toContainText(COMMUNITY_NAME);
  const draftCategory = await page.evaluate(
    (key) => JSON.parse(window.localStorage.getItem(key) ?? 'null')?.value.category,
    `postData-new-${SUBSCRIBER}`
  );
  expect(draftCategory).toBe(COMMUNITY_TAG);
});
