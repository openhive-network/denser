import { test, expect } from '../support/fixture-proxy-test';
import { CommunitiesPage } from '../support/pages/communitiesPage';
import { COMMUNITY_TAG, gotoCommunityLoggedIn } from '../support/communityContext';
import { MOBILE_VIEWPORT } from '../support/layoutShift';

/**
 * §10 — COM-15 — On a phone, a guest of a community only members may post in (type 2) reads why
 * instead of finding a New post control, though the community's name is a `hive-1…` one.
 *
 * Fixtures: `communityNewPostMembersOnly`, an overlay of COM-07's recording that sets `type_id` to 2
 * (generate-community-variants.mjs).
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- communityNewPostMembersOnly.spec
 */

test.use({
  fixtureTestName: 'communityNewPostMembersOnly',
  authenticatedUser: {},
  hasTouch: true,
  isMobile: true,
  viewport: MOBILE_VIEWPORT
});

test('COM-15 — A guest reads that only members can post in the community', async ({ page }) => {
  await gotoCommunityLoggedIn(page, COMMUNITY_TAG);

  const community = new CommunitiesPage(page);
  await expect(community.communityPostRestrictionNoteMobilePage).toBeVisible();
  await expect(community.communityPostRestrictionNoteMobilePage).toHaveText(
    'Only members can post in this community'
  );
  await expect(page.getByTestId('community-new-post-button')).toHaveCount(0);
});
