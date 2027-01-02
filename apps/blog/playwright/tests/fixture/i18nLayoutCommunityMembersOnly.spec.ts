import { test } from '../support/fixture-proxy-test';
import { testI18nRoutes } from '../support/i18nLayout';

/**
 * The note a guest of a members-only community reads in place of New post, in the pseudo-locale and
 * in Polish, at a desktop and two phone viewports, in a wide font: it is translated and fits
 * (playwright/support/i18n-layout.ts). The recording is communityNewPostMembersOnly.spec.ts's.
 */

test.use({ fixtureTestName: 'communityNewPostMembersOnly', authenticatedUser: {} });

testI18nRoutes([
  {
    id: 'COMMUNITY-MEMBERS-ONLY',
    path: '/trending/hive-194913',
    ready: '[data-testid="community-post-restriction-note"]:visible',
    loggedIn: true
  }
]);
