import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { UserListPage } from '../support/pages/userListPage';
import enBlog from '../../../locales/en/common_blog.json';

/**
 * A follow-list page whose list could not be read shows the read error with Retry, not an empty
 * list, whether the read fails or its answer fails the read client's shape check; Retry loads the list.
 *
 * `failRequests` drops every `bridge.get_follow_list` call at the proxy, so the server's read fails
 * and the browser reads the list itself. For the invalid answer the browser's calls are answered by
 * `page.route` before they reach the proxy.
 *
 * Fixtures: reuses `userLists` (ANON-LIST-02 variant: @hive.blog's blacklist).
 * Replay:  pnpm --filter @hive/blog test:fixture -- userListReadError
 */

test.use({ fixtureTestName: 'userLists' });

const USER_WITH_ENTRIES = 'hive.blog';
const USER_WITH_ENTRIES_BLACKLIST_COUNT = 8;
const FOLLOW_LIST = 'bridge.get_follow_list';
// The read is not retried by React Query (its backoff retries alone took about 7 s): the error shows at once.
const LIST_ERROR_TIMEOUT_MS = 5_000;

/** Answers the browser's follow-list reads with entries that are not accounts while `failing()` holds. */
const answerInvalidFollowList = async (page: Page, failing: () => boolean) => {
  await page.route('**/*', async (route) => {
    const request = route.request();
    const body = request.method() === 'POST' ? request.postDataJSON() : undefined;
    if (body?.method !== FOLLOW_LIST || !failing()) return route.fallback();
    await route.fulfill({
      json: { jsonrpc: '2.0', id: body.id, result: [{ name: 42 }] },
      headers: { 'access-control-allow-origin': '*' }
    });
  });
};

const FAILURES = [
  { id: 'LIST-READ-ERROR-01', name: 'a failed read', invalidAnswer: false },
  { id: 'LIST-READ-ERROR-02', name: 'an answer that fails the shape check', invalidAnswer: true }
];

test.describe('User Lists — read error', () => {
  for (const { id, name, invalidAnswer } of FAILURES) {
    test(`${id}: ${name} shows the error with Retry instead of an empty list, and Retry loads it`, async ({
      page,
      fixtureProxy
    }) => {
      test.setTimeout(90_000);
      let failing = true;
      const restore = fixtureProxy.failRequests(({ method }) => method === FOLLOW_LIST && failing);
      if (invalidAnswer) await answerInvalidFollowList(page, () => failing);
      const userList = new UserListPage(page);

      try {
        await userList.gotoListPage(USER_WITH_ENTRIES, 'blacklisted');
        await expect(userList.loadError).toContainText(enBlog.user_profile.lists.list.load_failed, {
          timeout: LIST_ERROR_TIMEOUT_MS
        });
        await expect(userList.emptyState).toHaveCount(0);
      } finally {
        failing = false;
        restore();
      }

      await userList.retryButton.click();

      await userList.expectAreaVisible();
      await userList.expectItemCount(USER_WITH_ENTRIES_BLACKLIST_COUNT);
      await expect(userList.loadError).toHaveCount(0);
    });
  }
});
