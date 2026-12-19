import type { Page, Route } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { FIXTURE_POSTING_WIF } from '../support/fixture-auth/constants';
import {
  installBroadcastInterceptor,
  expectVoteOperation,
  type BroadcastInterceptor
} from '../support/fixture-auth/broadcast-interceptor';
import { FULL_UPVOTE } from '../support/postVotingContext';
import {
  ACCOUNT,
  PAGE_WITH_HEADER,
  SAFE_STORAGE_PASSWORD,
  SIGN_IN_TIMEOUT_MS,
  answerKeyReferences,
  giveKeyRole
} from '../support/safeStorageContext';
import { TIMEOUTS } from '../support/constants';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * A login Condenser saved on the device (its hex-encoded `autopost2` entry) is taken over once: the
 * entry is removed on the first page load, before any request, and the user is asked "Continue as
 * @name?". Nothing is signed, and no extension asked, before the user accepts; the posting key is
 * then kept as chosen in the notice (on the device, unless the user unticks it), as the WIF sign-in
 * keeps an entered key. A failed sign-in is not tried again on the next page load; a tap outside the
 * notice does not end it, as condenser's entry is already gone.
 *
 *   CONDENSER-LOGIN-01 – no Condenser entry: no notice
 *   CONDENSER-LOGIN-02 – the entry is gone on the first load, nothing asked before accepting; a 503
 *                        challenge fails the sign-in, and the next load sends no login request
 *   CONDENSER-LOGIN-03 – a Keychain login asks Keychain nothing until accepted; "Not now" ends it
 *   CONDENSER-LOGIN-04 – "Remember for this tab" signs in with the key, writing no key to storage;
 *                        a vote in the tab then signs without asking for it
 *   CONDENSER-LOGIN-05 – the default, "Remember on this device (Safe Storage)", imports the key into
 *                        safe storage, and a vote after a reload signs through it without asking
 *   CONDENSER-LOGIN-06 – a click outside the notice leaves it open
 *   CONDENSER-LOGIN-07 – a Keychain login gets the notice though Keychain defines itself after the
 *                        page loaded; a cancel in Keychain, in another language, closes it quietly
 *   CONDENSER-LOGIN-08 – a Keychain login with no Keychain at Continue fails
 *   CONDENSER-LOGIN-09 – the notice's text is translated from the first frame it is in the page,
 *                        in English and Polish, never its translation keys

 * Fixtures: reuses `accountSwitchLogout`, whose page is anonymous until it signs in, and its WIF
 * sign-in of ACCOUNT, whose recorded posting authority is answered with FIXTURE_POSTING_WIF's key.
 * The server's own check of a sign-in (`verify_authority` of a transaction holding a random
 * challenge) cannot be recorded: `/api/auth/login` is answered in the browser as the server does.
 */

test.use({ fixtureTestName: 'accountSwitchLogout' });

// The first post of the recording's trending feed
const FIRST_POST_AUTHOR = 'solominer';
const FIRST_POST_PERMLINK = 'solos-solar-array-production-stats-september-2026';
const FIXTURE_PROXY_PORT = 8200;
const ANONYMOUS_OBSERVER = 'hive.blog';
const KEYCHAIN_CALLS_GLOBAL = '__condenserKeychainCalls';
const AUTH_REQUESTS = /\/api\/auth\/(challenge|login)$/;
const FIRST_NOTICE_TEXT_GLOBAL = '__condenserNoticeFirstText';
const NOTICE_TRANSLATION_KEYS = /condenser_login\.|password_form\./;
const NOTICE_TITLES = { en: `Continue as @${ACCOUNT}?`, pl: `Kontynuować jako @${ACCOUNT}?` } as const;

/** Condenser's `autopost2` entry: hex-encoded, tab-separated username, posting key, memo key, owner key, Keychain flag */
const condenserEntry = (postingWif: string, loginWithKeychain: boolean) =>
  Buffer.from([ACCOUNT, postingWif, '', '', loginWithKeychain ? 'true' : ''].join('\t'), 'utf8').toString('hex');

/** Plants Condenser's saved login before the first page load only, as Condenser left it. */
async function plantCondenserLogin(page: Page, entry: string): Promise<void> {
  await page.addInitScript((hex) => {
    if (sessionStorage.getItem('condenserPlanted')) return;
    sessionStorage.setItem('condenserPlanted', '1');
    window.localStorage.setItem('autopost2', hex);
    window.localStorage.setItem('saveLogin', 'yes');
  }, entry);
}

/** The login requests the page sends, from now on */
function recordAuthRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (AUTH_REQUESTS.test(pathname)) requests.push(pathname);
  });
  return requests;
}

/**
 * Records the notice's text as it is when the notice first enters the page: a mutation observer's
 * callback runs before the next paint, so this is the text of its first visible frame.
 */
async function recordFirstNoticeText(page: Page): Promise<void> {
  await page.addInitScript((textGlobal) => {
    const observer = new MutationObserver(() => {
      const element = document.querySelector('[data-testid="condenser-login-notice"]');
      if (!element) return;
      Reflect.set(window, textGlobal, element.textContent ?? '');
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  }, FIRST_NOTICE_TEXT_GLOBAL);
}

const condenserKeys = (page: Page) =>
  page.evaluate(() => ['autopost2', 'autopost', 'saveLogin'].filter((key) => window.localStorage.getItem(key) !== null));

const storedUser = (page: Page): Promise<{ username?: string; loginType?: string }> =>
  page.evaluate(() => JSON.parse(window.localStorage.getItem('user') || '{}'));

async function openPage(page: Page, path = PAGE_WITH_HEADER): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(new HomePage(page).loginBtn).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
}

/** Answers `/api/auth/login` with the user the server makes of the sign-in it is sent */
async function answerSignIn(page: Page): Promise<void> {
  await page.route('**/api/auth/login', (route) => {
    const { username, loginType, keyType, authenticateOnBackend } = route.request().postDataJSON();
    return route.fulfill({
      json: {
        isLoggedIn: true,
        username,
        avatarUrl: '',
        loginType,
        keyType,
        authenticateOnBackend,
        chatAuthToken: '',
        oauthConsent: {},
        strict: false
      }
    });
  });
}

const notice = (page: Page) => page.getByTestId('condenser-login-notice');

/**
 * Answers the reads the trending page makes once ACCOUNT signed in, which the anonymous recording
 * lacks: the feed and the communities as the recording has them for an anonymous visitor, no
 * subscriptions and no vote of ACCOUNT's. The server's own reads of the signed-in page, after
 * CONDENSER-LOGIN-05's reload, are beyond `page.route`: known misses.
 */
async function answerSignedInFeed(page: Page): Promise<void> {
  await page.route(
    (url) => url.hostname === 'localhost' && url.port === String(FIXTURE_PROXY_PORT),
    async (route: Route) => {
      const body: { id?: unknown; method?: string; params?: Record<string, unknown> } | null =
        route.request().method() === 'POST' ? route.request().postDataJSON() : null;
      const params = body?.params ?? {};
      const answer = (result: unknown) => route.fulfill({ json: { jsonrpc: '2.0', id: body?.id, result } });
      switch (body?.method) {
        case 'bridge.get_ranked_posts':
        case 'bridge.list_communities':
          if (params.observer !== ACCOUNT) return route.fallback();
          return route.fallback({ postData: { ...body, params: { ...params, observer: ANONYMOUS_OBSERVER } } });
        case 'bridge.list_all_subscriptions':
          return params.account === ACCOUNT ? answer([]) : route.fallback();
        case 'database_api.list_votes':
          return answer({ votes: [] });
        default:
          return route.fallback();
      }
    }
  );
}

/**
 * Upvotes the feed's first post at 100% (ACCOUNT votes through the weight slider) and expects the
 * vote broadcast, signed without asking for a key
 */
async function voteWithoutKeyPrompt(page: Page, broadcast: BroadcastInterceptor): Promise<void> {
  await new HomePage(page).getFirstPostUpvoteButton.click();
  await page.getByTestId('upvote-button-slider').click();
  await broadcast.waitForCount(1);
  expectVoteOperation(broadcast.calls[0], {
    voter: ACCOUNT,
    author: FIRST_POST_AUTHOR,
    permlink: FIRST_POST_PERMLINK,
    weight: FULL_UPVOTE
  });
  await expect(new LoginForm(page).enterYourPasswordForm).toHaveCount(0);
}

/** Defines a Keychain stub now, the page loaded, that answers every request with a cancel in Polish */
async function defineCancellingKeychain(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Callback = (response: object) => void;
    const cancel = (callback: Callback) =>
      callback({ success: false, error: 'user_cancel', message: 'Żądanie zostało anulowane przez użytkownika.', result: null });
    Reflect.set(window, 'hive_keychain', {
      requestSignBuffer: (_account: string, _message: string, _role: string, callback: Callback) => cancel(callback),
      requestSignTx: (_account: string, _tx: object, _role: string, callback: Callback) => cancel(callback)
    });
  });
}

test.describe('Condenser login migration', () => {
  test('CONDENSER-LOGIN-01 — no Condenser entry: nothing is shown', async ({ page }) => {
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toHaveCount(0);
    expect(authRequests).toEqual([]);
  });

  test('CONDENSER-LOGIN-02 — the entry is removed at once; a failed sign-in is not retried on the next load', async ({
    page
  }) => {
    await page.route('**/api/auth/challenge', (route) => route.fulfill({ status: 503, body: 'Service Unavailable' }));
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(notice(page).getByRole('heading')).toHaveText(`Continue as @${ACCOUNT}?`);
    expect(await condenserKeys(page)).toEqual([]);
    expect(authRequests).toEqual([]);

    await notice(page).getByTestId('condenser-login-continue').click();
    await expect(notice(page).getByTestId('condenser-login-failed')).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    expect(authRequests).toEqual(['/api/auth/challenge']);
    await notice(page).getByTestId('condenser-login-dismiss').click();
    await expect(notice(page)).toHaveCount(0);

    authRequests.length = 0;
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
    expect(await condenserKeys(page)).toEqual([]);
    expect(authRequests).toEqual([]);
  });

  test('CONDENSER-LOGIN-03 — a Keychain login asks Keychain nothing before the user accepts', async ({ page }) => {
    await page.addInitScript((callsGlobal) => {
      const calls: string[] = [];
      Reflect.set(window, callsGlobal, calls);
      const record = (method: string) => () => void calls.push(method);
      Reflect.set(window, 'hive_keychain', {
        requestSignBuffer: record('requestSignBuffer'),
        requestSignTx: record('requestSignTx'),
        requestBroadcast: record('requestBroadcast')
      });
    }, KEYCHAIN_CALLS_GLOBAL);
    await plantCondenserLogin(page, condenserEntry('', true));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(notice(page).getByTestId('remember-key-tab')).toHaveCount(0);
    expect(await condenserKeys(page)).toEqual([]);
    await notice(page).getByTestId('condenser-login-dismiss').click();
    await expect(notice(page)).toHaveCount(0);

    expect(await page.evaluate((callsGlobal) => Reflect.get(window, callsGlobal), KEYCHAIN_CALLS_GLOBAL)).toEqual([]);
    expect(authRequests).toEqual([]);
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-04 — "Remember for this tab" signs in with the key, writes no key to storage and votes', async ({
    page
  }) => {
    // The key is FIXTURE_POSTING_WIF, answered as the account's posting key
    const broadcast = await installBroadcastInterceptor(page);
    await answerSignedInFeed(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page, '/trending');

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('remember-key-tab').check();
    await expect(notice(page).getByTestId('remember-key-device')).not.toBeChecked();
    await notice(page).getByTestId('condenser-login-continue').click();

    await expect(notice(page)).toHaveCount(0, { timeout: SIGN_IN_TIMEOUT_MS });
    await expect.poll(() => storedUser(page), { timeout: SIGN_IN_TIMEOUT_MS }).toMatchObject({
      username: ACCOUNT,
      loginType: 'wif'
    });
    await expect(new HomePage(page).profileAvatarButton).toBeVisible();
    const storedKeys = await page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith('wif.')));
    expect(storedKeys).toEqual([]);

    await voteWithoutKeyPrompt(page, broadcast);
  });

  test('CONDENSER-LOGIN-05 — by default the key is kept in safe storage, and a vote after a reload signs through it', async ({
    page
  }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await answerSignedInFeed(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await answerKeyReferences(page);
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page, '/trending');

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(notice(page).getByTestId('remember-key-device')).toBeChecked();
    await expect(notice(page).getByTestId('remember-key-tab')).not.toBeChecked();
    await notice(page).getByTestId('condenser-login-continue').click();

    // Safe storage asks for the password the key is encrypted with
    const loginForm = new LoginForm(page);
    await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await loginForm.passwordToUnlockKeyInput.fill(SAFE_STORAGE_PASSWORD);
    await loginForm.passwordToUnlockKeySubmitButton.click();

    await expect.poll(() => storedUser(page), { timeout: SIGN_IN_TIMEOUT_MS }).toMatchObject({
      username: ACCOUNT,
      loginType: 'hbauth'
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(new HomePage(page).profileAvatarButton).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    expect(await storedUser(page)).toMatchObject({ username: ACCOUNT, loginType: 'hbauth' });
    await expect(notice(page)).toHaveCount(0);

    await voteWithoutKeyPrompt(page, broadcast);
  });

  test('CONDENSER-LOGIN-06 — a click outside the notice leaves it open; "Not now" closes it', async ({ page }) => {
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await page.mouse.click(5, 5);
    await expect(notice(page)).toBeVisible();

    await notice(page).getByTestId('condenser-login-dismiss').click();
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-07 — a Keychain login is offered before Keychain is defined; a cancel in Keychain closes it', async ({
    page
  }) => {
    await plantCondenserLogin(page, condenserEntry('none', true));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(notice(page).getByTestId('remember-key-device')).toHaveCount(0);
    await defineCancellingKeychain(page);
    await notice(page).getByTestId('condenser-login-continue').click();

    await expect(notice(page)).toHaveCount(0, { timeout: SIGN_IN_TIMEOUT_MS });
    expect(authRequests).not.toContain('/api/auth/login');
    expect(await storedUser(page)).not.toMatchObject({ username: ACCOUNT });
  });

  test('CONDENSER-LOGIN-08 — a Keychain login with no Keychain at Continue fails', async ({ page }) => {
    await plantCondenserLogin(page, condenserEntry('none', true));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-continue').click();

    await expect(notice(page).getByTestId('condenser-login-failed')).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    expect(authRequests).toEqual([]);
  });

  for (const locale of ['en', 'pl'] as const) {
    test(`CONDENSER-LOGIN-09-${locale} — the notice is translated from its first frame`, async ({ page, baseURL }) => {
      await setUiLocale(page.context(), locale, baseURL);
      await recordFirstNoticeText(page);
      await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
      await openPage(page);

      await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
      const firstText: unknown = await page.evaluate((textGlobal) => Reflect.get(window, textGlobal), FIRST_NOTICE_TEXT_GLOBAL);
      expect(firstText).toContain(NOTICE_TITLES[locale]);
      expect(firstText).not.toMatch(NOTICE_TRANSLATION_KEYS);
      await expect(notice(page).getByRole('heading')).toHaveText(NOTICE_TITLES[locale]);
    });
  }
});
