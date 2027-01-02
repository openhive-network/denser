import { readFileSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { TIMEOUTS } from '../support/constants';

/**
 * The next page of a post list whose query key changes while that page is fetched. The key holds the
 * namespace posts are read from, which turns from `bridge` to `lite` once the browser's
 * `lite.get_info` is answered. The browser asks it with its first post read when the answer the
 * server sent with the page is another node's: here the visitor chose a node of their own for lite.*. The end
 * of the list stays in view throughout, and NEXT-PAGE-NS-01 never scrolls a second time.
 *
 *   NEXT-PAGE-NS-01 – the next page of a profile tab and of a feed shows, requested once, whichever
 *                     way the answers to `lite.get_info` and to the page are timed
 *   NEXT-PAGE-NS-02 – the next page shows when the node, unreachable at the first lookup, answers
 *                     `lite.get_info` again during the page's fetch
 *   NEXT-PAGE-NS-03 – an empty next page ends the list: no more requests
 *   NEXT-PAGE-NS-04 – a tab that fits one page asks for no other
 *   NEXT-PAGE-NS-05 – a next page the API rejects is asked again by React Query's retries only
 *
 * `lite.get_info` and the next pages are answered inside the page, by a wrapped `fetch`: an answer has
 * to arrive before the fetch's own re-render, sooner than any network answer reliably does.
 *
 * Fixtures: reuses `userProfileTabs`; the next pages are copies of its posts.
 * Replay:  pnpm --filter @hive/blog test:fixture nextPageNamespace
 */

test.use({ fixtureTestName: 'userProfileTabs' });

/** Chosen for lite.* in the browser; its calls are all answered inside the page. */
const VISITORS_LITE_NODE = 'https://lite-node.test';
const PAGE_SIZE = 20;
const LAST_PAGE_SIZE = 5;
/** How long a list that must not ask for more is watched. */
const SETTLE_MS = 2_000;
/** For the failed lookup to reach the page's components. */
const LOOKUP_SETTLE_MS = 300;
/** LITE_READ_COOLDOWN_MS in packages/transaction/lib/lite-api.ts. */
const LITE_COOLDOWN_MS = 30_000;
/** React Query's three retries of a failed page wait 1 s, 2 s and 4 s. */
const RETRIES_TIMEOUT_MS = 20_000;

interface IRecordedPost {
  author: string;
  permlink: string;
  post_id: number;
}

const LISTS = [
  { name: 'profile tab', path: '/@hiveio/posts', recording: '0006-bridge.get_account_posts.json' },
  { name: 'feed', path: '/trending', recording: '0018-bridge.get_ranked_posts.json' }
];
const [PROFILE_TAB] = LISTS;
const ONE_PAGE_TAB = { path: '/@hiveio/comments', posts: 5 };

const TIMINGS = [
  { name: 'lite.get_info at once, the page later', infoMs: 0, pageMs: 300 },
  { name: 'both at once', infoMs: 0, pageMs: 0 },
  { name: 'lite.get_info later, the page at once', infoMs: 300, pageMs: 0 },
  { name: 'both later', infoMs: 300, pageMs: 300 }
];

const recordedPosts = (recording: string): IRecordedPost[] =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../mock/fixtures/userProfileTabs', recording), 'utf8'))
    .response.result;

/** `size` posts unlike the recorded ones, as page number `page` of the list. */
const pageOf = (posts: IRecordedPost[], page: number, size: number): IRecordedPost[] =>
  posts.slice(0, size).map((post, index) => ({
    ...post,
    permlink: `next-page-${page}-${index}`,
    post_id: 900_000_000 + page * PAGE_SIZE + index
  }));

interface INextPages {
  /** The answer to a read starting after the post with this permlink; an unlisted one is rejected. */
  pages: Record<string, IRecordedPost[]>;
  infoMs?: number;
  pageMs?: number;
  /** The first `lite.get_info` is held until `failLiteLookup` fails it; later ones are answered. */
  holdsFirstInfo?: boolean;
}

const PAGE_REQUESTS = '__nextPageRequests';
const FAIL_LOOKUP = '__failLiteLookup';
const CLOCK_AHEAD = '__clockAheadMs';

/** Answers `lite.get_info` and the reads of later pages in `page`, listing those reads as "method permlink". */
const answerNextPages = (page: Page, answers: INextPages) =>
  page.addInitScript(
    ({ pages, infoMs = 0, pageMs = 0, holdsFirstInfo = false, requestsKey, failKey, clockKey }) => {
      const requests: string[] = [];
      Reflect.set(window, requestsKey, requests);
      let isHeld = holdsFirstInfo;
      // Set before the app loads: its modules keep the `Date.now` they find
      const systemNow = Date.now;
      Reflect.set(window, clockKey, 0);
      Date.now = () => systemNow() + Reflect.get(window, clockKey);
      const info = {
        apps: { posts: 'lite_posts_test' },
        modes: ['native'],
        methods: ['get_ranked_posts', 'get_account_posts'],
        version: 'test',
        render_base: 'https://hive.blog'
      };
      const answer = async (id: unknown, outcome: object, delayMs: number) => {
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        return new Response(JSON.stringify({ jsonrpc: '2.0', id, ...outcome }), {
          headers: { 'content-type': 'application/json' }
        });
      };
      const networkFetch = window.fetch;
      window.fetch = (input, init) => {
        const body = typeof init?.body === 'string' ? init.body : '';
        if (!body.includes('"method"')) return networkFetch(input, init);
        const { id, method, params } = JSON.parse(body);
        if (method === 'lite.get_info') {
          if (!isHeld) return answer(id, { result: info }, infoMs);
          isHeld = false;
          return new Promise((_resolve, reject) => {
            Reflect.set(window, failKey, () => reject(new TypeError('Failed to fetch')));
          });
        }
        if (!/\.get_(account|ranked)_posts/.test(method) || !params.start_permlink) {
          return networkFetch(input, init);
        }
        requests.push(`${method} ${params.start_permlink}`);
        const posts = pages[params.start_permlink];
        return answer(
          id,
          posts ? { result: posts } : { error: { code: -32000, message: 'rejected' } },
          pageMs
        );
      };
    },
    { ...answers, requestsKey: PAGE_REQUESTS, failKey: FAIL_LOOKUP, clockKey: CLOCK_AHEAD }
  );

const pageRequests = (page: Page): Promise<string[]> =>
  page.evaluate((key) => Reflect.get(window, key), PAGE_REQUESTS);

/** Fails the held `lite.get_info`, and lets the time pass for which the browser trusts that failure. */
const failLiteLookup = async (page: Page) => {
  await page.evaluate((key) => Reflect.get(window, key)(), FAIL_LOOKUP);
  await page.waitForTimeout(LOOKUP_SETTLE_MS);
  await page.evaluate(({ key, elapsedMs }) => Reflect.set(window, key, elapsedMs), {
    key: CLOCK_AHEAD,
    elapsedMs: LITE_COOLDOWN_MS + 1_000
  });
};

const scrollToEnd = (page: Page) =>
  page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

const postItems = (page: Page) => page.getByTestId('post-list-item');

/** Opens a list and scrolls to its end as soon as its first page, of `size` posts, is there. */
const openAtEnd = async (page: Page, listPath: string, size = PAGE_SIZE) => {
  await page.goto(listPath);
  await expect(postItems(page)).toHaveCount(size, { timeout: TIMEOUTS.HYDRATION });
  await scrollToEnd(page);
};

const lastPermlink = (posts: IRecordedPost[]): string => posts[posts.length - 1].permlink;

test.beforeEach(({ page }) =>
  page.addInitScript(
    ({ key, node }) => {
      const value = new URLSearchParams({ v: '1', 's.lite': node }).toString();
      window.localStorage.setItem(key, JSON.stringify({ value, expiresAt: null, createdAt: Date.now() }));
    },
    { key: 'api-sets:blog', node: VISITORS_LITE_NODE }
  )
);

for (const list of LISTS) {
  for (const { name, infoMs, pageMs } of TIMINGS) {
    test(`NEXT-PAGE-NS-01: the next page of a ${list.name} shows, requested once (${name})`, async ({
      page
    }) => {
      const posts = recordedPosts(list.recording);
      const start = lastPermlink(posts);
      await answerNextPages(page, { pages: { [start]: pageOf(posts, 2, LAST_PAGE_SIZE) }, infoMs, pageMs });

      await openAtEnd(page, list.path);

      await expect(postItems(page)).toHaveCount(PAGE_SIZE + LAST_PAGE_SIZE, { timeout: TIMEOUTS.HYDRATION });
      const requests = await pageRequests(page);
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatch(/^lite\./);
      expect(requests[0]).toContain(start);
    });
  }

  test(`NEXT-PAGE-NS-02: the next page of a ${list.name} shows when the lite node is back`, async ({
    page
  }) => {
    const posts = recordedPosts(list.recording);
    const pages = { [lastPermlink(posts)]: pageOf(posts, 2, LAST_PAGE_SIZE) };
    await answerNextPages(page, { pages, holdsFirstInfo: true });

    await openAtEnd(page, list.path);
    await page.waitForFunction((key) => Reflect.has(window, key), FAIL_LOOKUP);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(postItems(page).first()).toBeInViewport();
    await failLiteLookup(page);
    expect(await pageRequests(page)).toEqual([]);
    await scrollToEnd(page);

    await expect(postItems(page)).toHaveCount(PAGE_SIZE + LAST_PAGE_SIZE, { timeout: TIMEOUTS.HYDRATION });
    expect((await pageRequests(page)).at(-1)).toMatch(/^lite\./);
  });
}

test('NEXT-PAGE-NS-03: an empty next page ends the list after one request', async ({ page }) => {
  const posts = recordedPosts(PROFILE_TAB.recording);
  await answerNextPages(page, { pages: { [lastPermlink(posts)]: [] } });

  await openAtEnd(page, PROFILE_TAB.path);
  await expect.poll(() => pageRequests(page), { timeout: TIMEOUTS.HYDRATION }).toHaveLength(1);
  await page.waitForTimeout(SETTLE_MS);

  expect(await pageRequests(page)).toHaveLength(1);
  await expect(postItems(page)).toHaveCount(PAGE_SIZE);
});

test('NEXT-PAGE-NS-04: a tab that fits one page asks for no other', async ({ page }) => {
  await answerNextPages(page, { pages: {} });

  await openAtEnd(page, ONE_PAGE_TAB.path, ONE_PAGE_TAB.posts);
  await page.waitForTimeout(SETTLE_MS);

  expect(await pageRequests(page)).toEqual([]);
});

test('NEXT-PAGE-NS-05: a rejected next page is not asked again once its error shows', async ({ page }) => {
  await answerNextPages(page, { pages: {} });

  await openAtEnd(page, PROFILE_TAB.path);
  const loadMoreError = page.getByTestId('load-more-error');
  await expect(loadMoreError).toBeVisible({ timeout: RETRIES_TIMEOUT_MS });
  await scrollToEnd(page);
  const requested = (await pageRequests(page)).length;
  await page.waitForTimeout(SETTLE_MS);

  expect(await pageRequests(page)).toHaveLength(requested);
  await expect(loadMoreError).toBeVisible();
});
