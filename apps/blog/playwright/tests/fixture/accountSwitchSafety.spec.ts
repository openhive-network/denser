import type { BrowserContext, Page, Route } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { ProfileUserMenu } from '../support/pages/profileUserMenu';
import { DEFAULT_USER, seedRememberedAccounts } from '../support/fixture-auth/seeder';
import type { User } from '@smart-signer/types/common';

/**
 * Account switching keeps accounts apart: removing one deletes the keys and
 * tokens stored for it, the server session follows every switch (also to an
 * account signed in on the client only), other tabs follow it, no data of the
 * previous account stays on screen, and a failed removal is reported. An account
 * the session no longer holds is dropped without its saved keys, which nobody
 * asked the user about.
 *
 * The session and localStorage are seeded as in accountSwitch.spec.ts. The
 * seeder's init script rewrites `localStorage['user']` on every navigation, so
 * the tests assert a switch without navigating afterwards.
 *
 * Record:  FIXTURE_MODE=record pnpm exec playwright test \
 *            --config=playwright.fixture.config.ts accountSwitchSafety
 * Replay:  pnpm --filter @hive/blog test:fixture -- accountSwitchSafety
 */

const CURRENT: User = { ...DEFAULT_USER, authenticateOnBackend: true };
const OTHER: User = { ...CURRENT, username: 'gtg' };
const THIRD: User = { ...CURRENT, username: 'blocktrades' };
const CLIENT_ONLY_OTHER: User = { ...OTHER, authenticateOnBackend: false };
const CSRF_HEADERS = { 'x-csrf-token': '1', 'sec-fetch-site': 'same-origin' };
// A page with the site header but no feed, to keep the recording small
const PAGE_WITH_HEADER = '/faq.html';
// A page with the subscriptions sidebar
const PAGE_WITH_SIDEBAR = '/trending';
// First of each account's subscribed communities (bridge.list_all_subscriptions)
const CURRENT_SUBSCRIPTION = 'hive-163772';
const OTHER_SUBSCRIPTION = 'hive-139531';

test.use({
  fixtureTestName: 'accountSwitchSafety',
  authenticatedUser: { authenticateOnBackend: true }
});

/** Credentials as the signers store them for `username`. */
function credentialsOf(username: string): Record<string, string> {
  return {
    [`wif.${username}@posting`]: JSON.stringify('posting-wif'),
    [`wif.${username}@active`]: JSON.stringify('active-wif'),
    [`hiveAuthData.${username}`]: JSON.stringify({ username, token: 'token', expire: 0, key: 'key' }),
    [`google_refresh_token.${username}`]: 'refresh-token',
    [`gdrive_encryption_key_wif.${username}`]: 'encryption-wif'
  };
}

/** Stores `credentials` before the first page script runs; entries a test removed stay removed. */
async function seedCredentials(context: BrowserContext, credentials: Record<string, string>): Promise<void> {
  await context.addInitScript((entries) => {
    if (window.localStorage.getItem('credentials-seeded') !== null) return;
    window.localStorage.setItem('credentials-seeded', '1');
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
  }, credentials);
}

async function readStoredKeys(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys(window.localStorage).sort());
}

async function readStoredCredentialsOf(page: Page, username: string): Promise<string[]> {
  const keys = Object.keys(credentialsOf(username));
  return (await readStoredKeys(page)).filter((key) => keys.includes(key));
}

async function readStoredUsername(page: Page): Promise<string> {
  return page.evaluate(() => JSON.parse(window.localStorage.getItem('user') || '{}').username);
}

async function readServerUser(context: BrowserContext): Promise<User> {
  return (await context.request.get('/api/users/me')).json();
}

async function readAccountInfoCookie(context: BrowserContext): Promise<string | undefined> {
  return (await context.cookies()).find((cookie) => cookie.name === 'account_info')?.value;
}

async function openUserMenu(page: Page): Promise<ProfileUserMenu> {
  const homePage = new HomePage(page);
  const profileMenu = new ProfileUserMenu(page);
  await expect(homePage.loginBtn).toBeHidden();
  await homePage.profileAvatarButton.click();
  await profileMenu.validateUserProfileManuIsOpen();
  return profileMenu;
}

/** Holds the requests to `url` until released, then answers them with `answer`; `count` tells how many were sent. */
async function holdRequests(page: Page, url: string, answer: (route: Route) => Promise<void>) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let sent = 0;
  await page.route(url, async (route) => {
    sent += 1;
    await released;
    await answer(route);
  });
  return { release, count: () => sent };
}

/** Neither switching to nor removing any of the menu's `count` accounts is on offer, nor does trying send a thing. */
async function expectAccountsDisabled(profileMenu: ProfileUserMenu, count: number): Promise<void> {
  await expect(profileMenu.accountSwitcherItems).toHaveCount(count);
  for (let index = 0; index < count; index += 1) {
    const item = profileMenu.accountSwitcherItems.nth(index);
    await expect(item).toHaveAttribute('aria-disabled', 'true');
    await expect(profileMenu.accountSwitcherRemoveButtons.nth(index)).toBeDisabled();
    // Past the pointer-events the disabled item turns off, as assistive technology clicks
    await profileMenu.accountSwitcherRemoveButtons.nth(index).dispatchEvent('click');
    await item.dispatchEvent('click');
  }
}

async function expectAccountsEnabled(profileMenu: ProfileUserMenu, count: number): Promise<void> {
  await expect(profileMenu.accountSwitcherItems).toHaveCount(count);
  for (let index = 0; index < count; index += 1) {
    await expect(profileMenu.accountSwitcherItems.nth(index)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(profileMenu.accountSwitcherRemoveButtons.nth(index)).toBeEnabled();
  }
}

test.describe('Account switching safety', () => {
  test('ACCOUNT-SWITCH-06: removing an account deletes the keys and tokens stored for it', async ({
    page,
    context
  }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER]);
    await seedCredentials(context, credentialsOf(OTHER.username));
    await page.goto(PAGE_WITH_HEADER);
    const profileMenu = await openUserMenu(page);
    await expect(profileMenu.accountSwitcherItems).toContainText(OTHER.username);
    await expect(page.getByTestId('account-switcher-login-method')).toContainText('WIF Key');

    await profileMenu.accountSwitcherRemoveButtons.click();
    // Its WIF keys are saved in plaintext: removing the account asks first
    await page.getByTestId('leave-saved-key-forget').click();

    await expect(profileMenu.accountSwitcherItems).toHaveCount(0);
    await expect.poll(() => readStoredCredentialsOf(page, OTHER.username)).toEqual([]);
    expect(await readStoredKeys(page)).toContain(`wif.${CURRENT.username}@posting`);
  });

  test('ACCOUNT-SWITCH-07: logging out deletes the keys and tokens of every account', async ({ page, context }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER]);
    await seedCredentials(context, { ...credentialsOf(CURRENT.username), ...credentialsOf(OTHER.username) });
    await page.goto(PAGE_WITH_HEADER);
    const profileMenu = await openUserMenu(page);

    const loggedOut = page.waitForResponse('**/api/auth/logout');
    await profileMenu.logoutLink.click();
    // The keys seeded here are saved in plaintext: signing out asks first
    await page.getByTestId('leave-saved-key-forget').click();
    await loggedOut;

    await expect.poll(() => readStoredCredentialsOf(page, CURRENT.username)).toEqual([]);
    expect(await readStoredCredentialsOf(page, OTHER.username)).toEqual([]);
  });

  test('ACCOUNT-SWITCH-08: a consent change survives switching away and back', async ({ context }) => {
    const chatClient = 'openhive_chat';
    const consenting = { ...CURRENT, oauthConsent: { [chatClient]: true } };
    await seedRememberedAccounts(context, [consenting, OTHER]);

    const revoked = await context.request.post('/api/auth/consent', {
      headers: CSRF_HEADERS,
      data: { oauthClientId: chatClient, consent: false }
    });
    expect(revoked.ok()).toBe(true);
    for (const username of [OTHER.username, CURRENT.username]) {
      const switched = await context.request.post('/api/auth/switch', { headers: CSRF_HEADERS, data: { username } });
      expect(switched.ok()).toBe(true);
    }

    const me = await readServerUser(context);
    expect(me.username).toBe(CURRENT.username);
    expect(me.oauthConsent[chatClient]).toBe(false);
  });

  test('ACCOUNT-SWITCH-09: the server session and a second tab follow a switch to a client-only account', async ({
    page,
    context
  }) => {
    await seedRememberedAccounts(context, [CURRENT, CLIENT_ONLY_OTHER]);
    await page.goto(PAGE_WITH_HEADER);
    const secondTab = await context.newPage();
    await secondTab.goto(PAGE_WITH_HEADER);
    const profileMenu = await openUserMenu(page);

    await profileMenu.accountSwitcherItems.click();

    await expect.poll(() => readStoredUsername(page)).toBe(CLIENT_ONLY_OTHER.username);
    // The server holds no unverified account: it stops acting as the previous one
    expect((await readServerUser(context)).isLoggedIn).toBe(false);
    expect(await readAccountInfoCookie(context)).toBeUndefined();
    const secondTabMenu = await openUserMenu(secondTab);
    await secondTabMenu.validateUserNameInProfileMenu(CLIENT_ONLY_OTHER.username);
    await secondTab.keyboard.press('Escape');

    await (await openUserMenu(page)).accountSwitcherItems.click();

    await expect.poll(async () => (await readServerUser(context)).username).toBe(CURRENT.username);
    expect(await readAccountInfoCookie(context)).toBe(`${CURRENT.username}:${CURRENT.loginType}`);
    await expect.poll(() => readStoredUsername(secondTab)).toBe(CURRENT.username);
  });

  test('ACCOUNT-SWITCH-10: after a switch the sidebar shows none of the previous account\'s subscriptions', async ({
    page,
    context,
    fixtureProxy
  }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER]);
    await page.goto(PAGE_WITH_SIDEBAR);
    const subscriptions = page.getByTestId('card-trending-comunities').filter({ hasText: 'My subscriptions' });
    await expect(subscriptions.locator(`a[href$="/trending/${CURRENT_SUBSCRIPTION}"]`)).toBeVisible();

    // While the new account's subscriptions load, nothing of the previous account's may stand in for them
    const release = fixtureProxy.holdResponses(
      (call) => call.method === 'bridge.list_all_subscriptions' && call.params.account === OTHER.username
    );
    try {
      const profileMenu = await openUserMenu(page);
      await profileMenu.accountSwitcherItems.click();
      await expect.poll(() => readStoredUsername(page)).toBe(OTHER.username);
      await expect(subscriptions.locator(`a[href$="/trending/${CURRENT_SUBSCRIPTION}"]`)).toHaveCount(0);
    } finally {
      release();
    }

    await expect(subscriptions.locator(`a[href$="/trending/${OTHER_SUBSCRIPTION}"]`)).toBeVisible();
    await expect(subscriptions.locator(`a[href$="/trending/${CURRENT_SUBSCRIPTION}"]`)).toHaveCount(0);
  });

  test('ACCOUNT-SWITCH-11: a failed removal shows an error and keeps the account', async ({ page, context }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER]);
    await page.route('**/api/auth/remove-account', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    );
    await page.goto(PAGE_WITH_HEADER);
    const profileMenu = await openUserMenu(page);

    await profileMenu.accountSwitcherRemoveButtons.click();

    await expect(page.getByText(`Could not remove ${OTHER.username}.`, { exact: true })).toBeVisible();
    await expect(profileMenu.accountSwitcherItems).toContainText(OTHER.username);
  });

  test('ACCOUNT-SWITCH-22: an account the session no longer holds is dropped, the keys saved for it stay', async ({
    page,
    context
  }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER]);
    await seedCredentials(context, credentialsOf(OTHER.username));
    await page.route('**/api/auth/switch', (route) =>
      route.fulfill({ status: 401, contentType: 'application/json', body: '{}' })
    );
    await page.goto(PAGE_WITH_HEADER);
    const profileMenu = await openUserMenu(page);

    await profileMenu.accountSwitcherItems.click();

    await expect(
      page.getByText(`Could not switch to ${OTHER.username}. Please sign in again.`, { exact: true })
    ).toBeVisible();
    await expect(profileMenu.accountSwitcherItems).toHaveCount(0);
    // Its tokens go with the session; the WIF keys saved in plaintext only once the user says so
    await expect
      .poll(() => readStoredCredentialsOf(page, OTHER.username))
      .toEqual([`wif.${OTHER.username}@active`, `wif.${OTHER.username}@posting`]);
  });

  test('ACCOUNT-SWITCH-15: the stored Google Drive encryption keys are removed on load, the WIF keys stay', async ({
    page,
    context
  }) => {
    await seedCredentials(context, {
      ...credentialsOf(CURRENT.username),
      ...credentialsOf(OTHER.username),
      gdrive_encryption_key_wif: 'shared-encryption-wif'
    });
    await page.goto(PAGE_WITH_HEADER);

    await expect
      .poll(async () => (await readStoredKeys(page)).filter((key) => key.startsWith('gdrive_encryption_key_wif')))
      .toEqual([]);
    expect(await readStoredKeys(page)).toEqual(
      expect.arrayContaining([`wif.${CURRENT.username}@posting`, `wif.${OTHER.username}@active`])
    );
  });

  test('ACCOUNT-SWITCH-16: signing out while a switch is under way stays signed out', async ({ page, context }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER]);
    let releaseSwitch = () => {};
    const switchReleased = new Promise<void>((resolve) => (releaseSwitch = resolve));
    // The server switched, but its answer reaches the page only once released
    await page.route('**/api/auth/switch', async (route) => {
      const response = await route.fetch();
      await switchReleased;
      await route.fulfill({ response });
    });
    await page.goto(PAGE_WITH_HEADER);
    const switching = page.waitForRequest('**/api/auth/switch');
    await (await openUserMenu(page)).accountSwitcherItems.click();
    await switching;

    const profileMenu = await openUserMenu(page);
    const loggedOut = page.waitForResponse('**/api/auth/logout');
    await profileMenu.logoutLink.click();
    await loggedOut;
    const lateSessionEnded = page.waitForResponse('**/api/auth/logout');
    releaseSwitch();
    await lateSessionEnded;

    await expect(new HomePage(page).loginBtn).toBeVisible();
    expect(await readStoredUsername(page)).toBe('');
    expect((await readServerUser(context)).isLoggedIn).toBe(false);
  });

  test('ACCOUNT-SWITCH-17: while a switch is pending the reopened menu offers no other switch or removal', async ({
    page,
    context
  }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER, THIRD]);
    const switches = await holdRequests(page, '**/api/auth/switch', (route) => route.continue());
    const removals = await holdRequests(page, '**/api/auth/remove-account', (route) => route.continue());
    await page.goto(PAGE_WITH_HEADER);
    await (await openUserMenu(page)).accountSwitcherItems.filter({ hasText: OTHER.username }).click();
    await expect.poll(switches.count).toBe(1);

    const profileMenu = await openUserMenu(page);
    await expectAccountsDisabled(profileMenu, 2);
    switches.release();

    await expect.poll(() => readStoredUsername(page)).toBe(OTHER.username);
    await expectAccountsEnabled(profileMenu, 2);
    expect(switches.count()).toBe(1);
    expect(removals.count()).toBe(0);
    expect((await readServerUser(context)).username).toBe(OTHER.username);

    await profileMenu.accountSwitcherItems.filter({ hasText: CURRENT.username }).click();
    await expect.poll(() => readStoredUsername(page)).toBe(CURRENT.username);
  });

  test('ACCOUNT-SWITCH-18: after a failed switch the accounts can be used again', async ({ page, context }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER, THIRD]);
    const switches = await holdRequests(page, '**/api/auth/switch', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    );
    await page.goto(PAGE_WITH_HEADER);
    await (await openUserMenu(page)).accountSwitcherItems.filter({ hasText: OTHER.username }).click();
    await expect.poll(switches.count).toBe(1);

    const profileMenu = await openUserMenu(page);
    await expectAccountsDisabled(profileMenu, 2);
    switches.release();

    await expect(page.getByText(`Could not switch to ${OTHER.username}. Please sign in again.`, { exact: true })).toBeVisible();
    await expectAccountsEnabled(profileMenu, 2);
    expect(await readStoredUsername(page)).toBe(CURRENT.username);
  });

  test('ACCOUNT-SWITCH-19: while a removal is pending the reopened menu offers no switch or other removal', async ({
    page,
    context
  }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER, THIRD]);
    const switches = await holdRequests(page, '**/api/auth/switch', (route) => route.continue());
    const removals = await holdRequests(page, '**/api/auth/remove-account', (route) => route.continue());
    await page.goto(PAGE_WITH_HEADER);
    const profileMenu = await openUserMenu(page);
    await profileMenu.accountSwitcherItems
      .filter({ hasText: THIRD.username })
      .getByTestId('account-switcher-remove')
      .click();
    await expect.poll(removals.count).toBe(1);

    await page.keyboard.press('Escape');
    await expect(profileMenu.profileMenuContent).toBeHidden();
    await openUserMenu(page);
    await expectAccountsDisabled(profileMenu, 2);
    removals.release();

    await expectAccountsEnabled(profileMenu, 1);
    await expect(profileMenu.accountSwitcherItems).toContainText(OTHER.username);
    expect(removals.count()).toBe(1);
    expect(switches.count()).toBe(0);
  });

  test('ACCOUNT-SWITCH-20: a switch chosen while offline fails at once', async ({ page, context }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER]);
    await page.goto(PAGE_WITH_HEADER);
    const profileMenu = await openUserMenu(page);
    await context.setOffline(true);
    await profileMenu.accountSwitcherItems.click();

    await expect(page.getByText(`Could not switch to ${OTHER.username}. Please sign in again.`, { exact: true })).toBeVisible();
    await context.setOffline(false);
    await expectAccountsEnabled(await openUserMenu(page), 1);
  });

  test('ACCOUNT-SWITCH-21: once a sign-out dropped the pending switch, the accounts can be used again', async ({
    page,
    context
  }) => {
    await seedRememberedAccounts(context, [CURRENT, OTHER, THIRD]);
    const switches = await holdRequests(page, '**/api/auth/switch', (route) => route.fulfill({ json: OTHER }));
    await page.goto(PAGE_WITH_HEADER);
    await (await openUserMenu(page)).accountSwitcherItems.filter({ hasText: OTHER.username }).click();
    await expect.poll(switches.count).toBe(1);
    const loggedOut = page.waitForResponse('**/api/auth/logout');
    await (await openUserMenu(page)).logoutLink.click();
    await loggedOut;
    await expect(new HomePage(page).loginBtn).toBeVisible();

    // Signed in again in another tab, which this one follows without a reload
    await page.evaluate((accounts) => {
      window.localStorage.setItem('accounts', JSON.stringify(accounts));
      window.localStorage.setItem('user', JSON.stringify(accounts[0]));
      const otherTab = new BroadcastChannel('denser-accounts');
      otherTab.postMessage({ type: 'accounts-changed' });
      otherTab.close();
    }, [CURRENT, OTHER, THIRD]);
    const profileMenu = await openUserMenu(page);
    await expectAccountsDisabled(profileMenu, 2);
    switches.release();

    await expectAccountsEnabled(profileMenu, 2);
    expect(await readStoredUsername(page)).toBe(CURRENT.username);
  });
});
