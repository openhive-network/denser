import type { APIResponse, BrowserContext, Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { ProfileUserMenu } from '../support/pages/profileUserMenu';
import { SettingsPage } from '../support/pages/settingsPage';
import { TIMEOUTS } from '../support/constants';
import { OBSERVER, gotoLoggedIn } from '../support/postDisplayContext';
import { asFypPage, recordedRankedPosts, serveFollowLists, serveFypFeed, type FypPost } from '../support/fypApiStub';
import { expectPreferences, preferencesStorageKey } from '../support/userSettingsContext';
import enBlog from '../../../locales/en/common_blog.json';

/**
 * The Home page preference: which feed `/` shows a signed-in reader. The proxy picks it from the
 * `home_page` cookie, which the page mirrors from the stored preference, when the observer cookie
 * names the same account; everyone else gets Trending.
 *
 * Fixtures: `homePageFeed`, the feeds of `forYouSignOut` plus a following feed with posts. The empty
 * one is VIEW-06f in loggedInMyFeeds.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- homePagePreference
 */

test.use({ fixtureTestName: 'homePageFeed', authenticatedUser: {} });

const TRENDING_POSTS = recordedRankedPosts('loggedInHomeFeeds', '0001-bridge.get_ranked_posts.json');
const FOLLOWING_POSTS = recordedRankedPosts('homePageFeed', '0001-bridge.get_account_posts.json');
const MY_FRIENDS = enBlog.navigation.communities_nav.my_friends;
const TRENDING = enBlog.select_sort.posts_sort.trending;
const FOR_YOU = enBlog.select_sort.posts_sort.for_you;
const HOME_PAGE_COOKIE = 'home_page';
const ACTIVE_NAV_LINK = /(^|\s)text-destructive(\s|$)/;

const postPath = ({ author, permlink }: FypPost) => `/@${author}/${permlink}`;
const postLink = (page: Page, post: FypPost): Locator =>
  page.locator(`li[data-testid="post-list-item"] a[href*="${postPath(post)}"]`).first();
const logo = (page: Page) => page.locator('header a[href="/"]');

async function cookieValue(context: BrowserContext, name: string): Promise<string | undefined> {
  return (await context.cookies()).find((cookie) => cookie.name === name)?.value;
}

/** Picks `label` as the home page in Settings and waits until the server can read the choice. */
async function chooseHomePage(page: Page, label: string, choice: 'my-friends' | 'for-you'): Promise<void> {
  const settings = new SettingsPage(page);
  await gotoLoggedIn(page, `/@${OBSERVER}/settings`);
  await settings.waitForReady();
  await settings.setPreferenceByLabel(settings.homePageSelectTrigger, label);
  await expectPreferences(page, { home_page: choice });
  await expect.poll(() => cookieValue(page.context(), HOME_PAGE_COOKIE)).toBe(`${OBSERVER}:${choice}`);
}

async function expectServedTrending(response: APIResponse): Promise<void> {
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).not.toContain(`${postPath(FOLLOWING_POSTS[0])}"`);
  expect(html).toMatch(/<link rel="canonical" href="[^"]*\/trending"/);
}

test.describe('Home page preference', () => {
  test('HOME-PREF-01 — without a choice / shows a signed-in reader Trending', async ({ page }) => {
    const homePage = new HomePage(page);
    await gotoLoggedIn(page, '/');

    await expect(postLink(page, TRENDING_POSTS[0])).toBeVisible();
    await expect(homePage.getFilterPosts).toHaveText(TRENDING);
    await expect(homePage.getNavPostsLink).toHaveClass(ACTIVE_NAV_LINK);
    expect(await cookieValue(page.context(), HOME_PAGE_COOKIE)).toBeUndefined();
  });

  test('HOME-PREF-02 — My friends: the logo leads to the following feed without a reload, and the server renders it', async ({
    page
  }) => {
    const homePage = new HomePage(page);
    // `/` is in the client router's cache as Trending before the choice
    await gotoLoggedIn(page, '/');
    await expect(postLink(page, TRENDING_POSTS[0])).toBeVisible();

    await chooseHomePage(page, MY_FRIENDS, 'my-friends');
    await logo(page).click();
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(postLink(page, FOLLOWING_POSTS[0])).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(homePage.getMainTimeLineOfPosts).toHaveCount(FOLLOWING_POSTS.length);
    await expect(homePage.getCommunityNameElement).toHaveText(MY_FRIENDS);
    await expect(homePage.getNavPostsLink).not.toHaveClass(ACTIVE_NAV_LINK);

    const response = await page.context().request.get('/');
    expect(response.headers()['cache-control']).toContain('no-store');
    expect(response.headers()['cache-control']).not.toContain('public');
    expect(await response.text()).toContain(`${postPath(FOLLOWING_POSTS[0])}"`);
  });

  test('HOME-PREF-03 — going back to Trending takes / back within the same page', async ({ page }) => {
    const settings = new SettingsPage(page);
    await chooseHomePage(page, MY_FRIENDS, 'my-friends');
    await logo(page).click();
    await expect(postLink(page, FOLLOWING_POSTS[0])).toBeVisible({ timeout: TIMEOUTS.HYDRATION });

    await page.goBack();
    await settings.setPreferenceByLabel(settings.homePageSelectTrigger, TRENDING);
    await expect.poll(() => cookieValue(page.context(), HOME_PAGE_COOKIE)).toBeUndefined();
    await logo(page).click();
    await expect(postLink(page, TRENDING_POSTS[0])).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(new HomePage(page).getFilterPosts).toHaveText(TRENDING);
  });

  test('HOME-PREF-04 — For You: / lists it and the sort selector names it', async ({ page }) => {
    const homePage = new HomePage(page);
    const feed = asFypPage(TRENDING_POSTS.slice(3, 6));
    await serveFollowLists(page, {});
    await serveFypFeed(page, [feed]);
    await chooseHomePage(page, FOR_YOU, 'for-you');

    await gotoLoggedIn(page, '/');
    await expect(postLink(page, feed[0])).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(homePage.getMainTimeLineOfPosts).toHaveCount(feed.length);
    await expect(homePage.getFilterPosts).toHaveText(FOR_YOU);
    await expect(page).toHaveURL(/:\d+\/$/);
  });

  test('HOME-PREF-05 — a For You choice on a site without it serves Trending', async ({
    playwright,
    feedCacheBaseURL
  }) => {
    test.skip(!feedCacheBaseURL, 'no blog serves with FYP_API_URL unset');
    const request = await playwright.request.newContext({ baseURL: feedCacheBaseURL });
    const cookie = `observer=${OBSERVER}; ${HOME_PAGE_COOKIE}=${OBSERVER}:for-you`;
    await expectServedTrending(await request.get('/', { headers: { cookie } }));
    await request.dispose();
  });

  test("HOME-PREF-06 — signed out, or with another account's choice, / is Trending", async ({
    playwright,
    baseURL
  }) => {
    const request = await playwright.request.newContext({ baseURL });
    const anonymous = await request.get('/');
    expect(anonymous.headers()['cache-control']).toMatch(/^public, s-maxage=/);
    await expectServedTrending(anonymous);
    for (const cookie of [
      `${HOME_PAGE_COOKIE}=${OBSERVER}:my-friends`,
      `observer=${OBSERVER}; ${HOME_PAGE_COOKIE}=gtg:my-friends`
    ]) {
      await expectServedTrending(await request.get('/', { headers: { cookie } }));
    }
    await request.dispose();
  });

  test('HOME-PREF-07 — signing out on a personal / goes to Trending and drops the cookies', async ({ page }) => {
    const homePage = new HomePage(page);
    await chooseHomePage(page, MY_FRIENDS, 'my-friends');
    await logo(page).click();
    await expect(postLink(page, FOLLOWING_POSTS[0])).toBeVisible({ timeout: TIMEOUTS.HYDRATION });

    await homePage.profileAvatarButton.click();
    await new ProfileUserMenu(page).logoutLink.click();

    await expect(page).toHaveURL(/\/trending$/, { timeout: TIMEOUTS.HYDRATION });
    await expect(homePage.getFilterPosts).toHaveText(TRENDING);
    await expect(homePage.getMainTimeLineOfPosts.first()).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    expect(await cookieValue(page.context(), HOME_PAGE_COOKIE)).toBeUndefined();
    expect(await cookieValue(page.context(), 'observer')).toBeUndefined();

    await logo(page).click();
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(homePage.getFilterPosts).toHaveText(TRENDING);
  });

  test('HOME-PREF-08 — an open / follows the stored choice when the cookies were missing, and they outlive the browser session', async ({
    page,
    context
  }) => {
    await context.clearCookies({ name: 'observer' });
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      [
        preferencesStorageKey(OBSERVER),
        JSON.stringify({ value: { home_page: 'my-friends' }, expiresAt: null, createdAt: 0 })
      ] as const
    );
    await gotoLoggedIn(page, '/');

    await expect(postLink(page, FOLLOWING_POSTS[0])).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    const now = Date.now() / 1000;
    for (const name of ['observer', HOME_PAGE_COOKIE]) {
      const cookie = (await context.cookies()).find((candidate) => candidate.name === name);
      expect(cookie?.expires, `${name} expiry`).toBeGreaterThan(now);
    }
  });
});
