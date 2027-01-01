import type { Page, Route } from '@playwright/test';
import enSmartSigner from '@smart-signer/locales/en/smart-signer.json';
import { test, expect } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { ProfileUserMenu } from '../support/pages/profileUserMenu';
import { FIXTURE_POSTING_WIF, STRANGER_WIF } from '../support/fixture-auth/constants';
import {
  installBroadcastInterceptor,
  expectVoteOperation,
  type BroadcastInterceptor
} from '../support/fixture-auth/broadcast-interceptor';
import { FULL_UPVOTE } from '../support/postVotingContext';
import {
  ACCOUNT,
  OTHER_ACCOUNT,
  PAGE_WITH_HEADER,
  SAFE_STORAGE_PASSWORD,
  SIGN_IN_TIMEOUT_MS,
  answerKeyReferences,
  giveKeyRole
} from '../support/safeStorageContext';
import { TIMEOUTS } from '../support/constants';
import { clickUntilOpen } from '../support/uiPrimitives';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * A login Condenser saved on the device (its hex-encoded `autopost2` entry) is taken over on the first
 * page load: its entries go, and the login is kept in one of this site's own while the user is asked
 * "Continue as @name?". Its posting key, maybe the user's only copy, counts from then on as a key saved
 * in plaintext: it is removed only once the user moved it into safe storage or said to forget it.
 * Nothing is signed, and no extension asked, before the user accepts, also after a sign-in that failed.
 * A tap outside the notice is no answer.
 *
 *   CONDENSER-LOGIN-01 – no Condenser entry: no notice
 *   CONDENSER-LOGIN-02 – nothing asked before accepting; a 503 challenge fails the sign-in and the next
 *                        load asks again, sending no login request; "Not now" keeps the key and asks
 *                        again after a day
 *   CONDENSER-LOGIN-03 – a Keychain login asks Keychain nothing until accepted; "Not now" ends it
 *   CONDENSER-LOGIN-04 – "Forget saved key" asks to confirm, then leaves nothing of the login; Cancel
 *                        goes back to the notice
 *   CONDENSER-LOGIN-05 – "Set a password" after signing in moves the key into safe storage, and a vote
 *                        after a reload signs through it without asking
 *   CONDENSER-LOGIN-06 – a click outside the notice leaves it open; Escape is "Not now"
 *   CONDENSER-LOGIN-07 – a Keychain login gets the notice though Keychain defines itself after the
 *                        page loaded; a cancel in Keychain, in another language, closes it quietly
 *   CONDENSER-LOGIN-08 – a Keychain login with no Keychain at Continue fails
 *   CONDENSER-LOGIN-09 – the notice's text is translated from the first frame it is in the page,
 *                        in English and Polish, never its translation keys
 *   CONDENSER-LOGIN-10 – a page left before the answer keeps the login: the next page asks again,
 *                        and accepting there signs in with the key
 *   CONDENSER-LOGIN-11 – "Not now" to the password keeps the key saved, as Condenser had it, and a vote
 *                        after a reload signs with it without asking
 *   CONDENSER-LOGIN-12 – after a sign-in that failed, one another way: signing out asks about the key,
 *                        and forgetting it leaves nothing for the next user of the browser
 *   CONDENSER-LOGIN-13 – the notice closes once it is answered in another tab
 *   CONDENSER-LOGIN-14 – a key no longer the account's signs nobody in: the key prompt opens, saying why,
 *                        and closing it is "Not now" (it was a failed sign-in, and the key removed, until
 *                        the key was asked for)
 *   CONDENSER-LOGIN-15 – another account's login found in another tab: that tab asks about it, the notice
 *                        of the first closes, and its key stays saved for its account
 *   CONDENSER-LOGIN-16 – the account's key typed into that prompt signs in, and the saved one goes; kept
 *                        for the tab, it signs the first vote without asking
 *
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
const NOTICE_TRANSLATION_KEYS = /condenser_login\.|key_protection\./;
const NOTICE_TITLES = { en: `Continue as @${ACCOUNT}?`, pl: `Kontynuować jako @${ACCOUNT}?` } as const;

/** Condenser's `autopost2` entry: hex-encoded, tab-separated username, posting key, memo key, owner key, Keychain flag */
const condenserEntry = (postingWif: string, loginWithKeychain: boolean, username: string = ACCOUNT) =>
  Buffer.from([username, postingWif, '', '', loginWithKeychain ? 'true' : ''].join('\t'), 'utf8').toString('hex');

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

/** The posting key planted, in plaintext and as Condenser's hex-encoded entry holds it */
const PLANTED_KEY = [FIXTURE_POSTING_WIF, Buffer.from(FIXTURE_POSTING_WIF, 'utf8').toString('hex')];
/** Where the site keeps the login until it is answered, and the key once signed in with it */
const KEPT_LOGIN = 'condenserLogin';
const SAVED_POSTING_KEY = `wif.${ACCOUNT}@posting`;

/** The localStorage entries that hold the planted posting key */
const entriesWithKey = (page: Page): Promise<string[]> =>
  page.evaluate(
    (forms) =>
      Object.entries(window.localStorage)
        .filter(([, value]) => forms.some((form) => String(value).includes(form)))
        .map(([key]) => key),
    PLANTED_KEY
  );

/** The URLs of the requests the page sends, from now on, with the planted posting key in them */
function recordRequestsWithKey(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    const sent = `${request.url()} ${request.postData() ?? ''}`;
    if (PLANTED_KEY.some((form) => sent.includes(form))) requests.push(request.url());
  });
  return requests;
}

/** Ends the day's rest after "Not now" */
const endSnooze = (page: Page) =>
  page.evaluate((entry) => window.localStorage.removeItem(entry), `keyProtectionSnoozed.${ACCOUNT}`);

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
const keyProtection = (page: Page) => page.getByTestId('key-protection-dialog');
const forgetDialog = (page: Page) => page.getByTestId('forget-saved-key-dialog');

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

/** Signs ACCOUNT in through the sign-in dialog with its posting key typed in, remembered for the tab only */
async function signInWithTypedKey(page: Page): Promise<void> {
  const loginForm = new LoginForm(page);
  await clickUntilOpen(new HomePage(page).loginBtn, loginForm.loginDialog);
  await loginForm.otherSignInOptionsButton.click();
  await loginForm.otherSignInOptionsUsernameInput.fill(ACCOUNT);
  await loginForm.signInWithWifButton.click();
  await loginForm.postingPrivateKeyInput.fill(FIXTURE_POSTING_WIF);
  await loginForm.rememberKeyForTabCheckbox.check();
  await loginForm.postingPrivateKeySubmitButton.click();
  await expect.poll(() => storedUser(page), { timeout: SIGN_IN_TIMEOUT_MS }).toMatchObject({ username: ACCOUNT, loginType: 'wif' });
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

  test('CONDENSER-LOGIN-02 — a failed sign-in and "Not now" keep the login; nothing is sent unasked', async ({ page }) => {
    await page.route('**/api/auth/challenge', (route) => route.fulfill({ status: 503, body: 'Service Unavailable' }));
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await expect(notice(page).getByRole('heading')).toHaveText(`Continue as @${ACCOUNT}?`);
    await expect(notice(page).getByTestId('condenser-login-continue')).toBeFocused();
    expect(authRequests).toEqual([]);
    expect(await condenserKeys(page)).toEqual([]);

    await notice(page).getByTestId('condenser-login-continue').click();
    await expect(notice(page).getByTestId('condenser-login-failed')).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    expect(authRequests).toEqual(['/api/auth/challenge']);
    await notice(page).getByTestId('condenser-login-dismiss').click();
    await expect(notice(page)).toHaveCount(0);

    authRequests.length = 0;
    await openPage(page);
    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-dismiss').click();
    await expect(notice(page)).toHaveCount(0);
    expect(await entriesWithKey(page)).toEqual([KEPT_LOGIN]);

    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
    await endSnooze(page);
    await openPage(page);
    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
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
    await expect(notice(page).getByTestId('condenser-login-forget')).toHaveCount(0);
    await notice(page).getByTestId('condenser-login-dismiss').click();
    await expect(notice(page)).toHaveCount(0);
    expect(await condenserKeys(page)).toEqual([]);

    expect(await page.evaluate((callsGlobal) => Reflect.get(window, callsGlobal), KEYCHAIN_CALLS_GLOBAL)).toEqual([]);
    expect(authRequests).toEqual([]);
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-04 — "Forget saved key" asks to confirm and leaves nothing of the login', async ({ page }) => {
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-forget').click();
    await expect(forgetDialog(page)).toContainText('Make sure you have another copy.');
    await expect(notice(page)).toHaveCount(0);
    await forgetDialog(page).getByTestId('forget-saved-key-cancel').click();
    await expect(forgetDialog(page)).toHaveCount(0);
    await expect(notice(page)).toBeVisible();
    expect(await entriesWithKey(page)).toEqual([KEPT_LOGIN]);

    await notice(page).getByTestId('condenser-login-forget').click();
    await forgetDialog(page).getByTestId('forget-saved-key-confirm').click();
    await expect(forgetDialog(page)).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);
    expect(await entriesWithKey(page)).toEqual([]);
    expect(authRequests).toEqual([]);

    // The page behind the two dialogs takes clicks again
    await new HomePage(page).loginBtn.click();
    await expect(new LoginForm(page).loginDialog).toBeVisible();
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-05 — "Set a password" moves the key into safe storage, and a vote after a reload signs through it', async ({
    page
  }) => {
    const requestsWithKey = recordRequestsWithKey(page);
    const broadcast = await installBroadcastInterceptor(page);
    await answerSignedInFeed(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await answerKeyReferences(page);
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page, '/trending');

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-continue').click();

    // Saved as Condenser had it until safe storage, which asks for a password to encrypt it with, holds it
    await expect(keyProtection(page)).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    expect(await entriesWithKey(page)).toEqual([SAVED_POSTING_KEY]);
    await keyProtection(page).getByTestId('key-protection-set-password').click();
    const loginForm = new LoginForm(page);
    await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await loginForm.passwordToUnlockKeyInput.fill(SAFE_STORAGE_PASSWORD);
    await loginForm.passwordToUnlockKeySubmitButton.click();

    await expect.poll(() => storedUser(page), { timeout: SIGN_IN_TIMEOUT_MS }).toMatchObject({
      username: ACCOUNT,
      loginType: 'hbauth'
    });
    await expect(notice(page)).toHaveCount(0);
    expect(await entriesWithKey(page)).toEqual([]);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(new HomePage(page).profileAvatarButton).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    expect(await storedUser(page)).toMatchObject({ username: ACCOUNT, loginType: 'hbauth' });
    await expect(notice(page)).toHaveCount(0);

    await voteWithoutKeyPrompt(page, broadcast);
    expect(requestsWithKey).toEqual([]);
  });

  test('CONDENSER-LOGIN-06 — a click outside the notice leaves it open; Escape is "Not now"', async ({ page }) => {
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await page.mouse.click(5, 5);
    await expect(notice(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(notice(page)).toHaveCount(0);
    expect(await entriesWithKey(page)).toEqual([KEPT_LOGIN]);
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-07 — a Keychain login is offered before Keychain is defined; a cancel in Keychain closes it', async ({
    page
  }) => {
    await plantCondenserLogin(page, condenserEntry('none', true));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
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

  test('CONDENSER-LOGIN-10 — a page left before the answer keeps the login; the next page asks again', async ({ page }) => {
    await answerSignedInFeed(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);
    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });

    await openPage(page, '/trending');

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-continue').click();
    await expect(notice(page)).toHaveCount(0, { timeout: SIGN_IN_TIMEOUT_MS });
    await expect.poll(() => storedUser(page), { timeout: SIGN_IN_TIMEOUT_MS }).toMatchObject({
      username: ACCOUNT,
      loginType: 'wif'
    });
    expect(await condenserKeys(page)).toEqual([]);
  });

  test('CONDENSER-LOGIN-11 — "Not now" to the password keeps the key saved, and a vote after a reload signs with it', async ({
    page
  }) => {
    const requestsWithKey = recordRequestsWithKey(page);
    const broadcast = await installBroadcastInterceptor(page);
    await answerSignedInFeed(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page, '/trending');

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-continue').click();
    await expect(keyProtection(page)).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await keyProtection(page).getByTestId('key-protection-not-now').click();
    await expect(keyProtection(page)).toHaveCount(0);
    expect(await entriesWithKey(page)).toEqual([SAVED_POSTING_KEY]);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(new HomePage(page).profileAvatarButton).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    expect(await storedUser(page)).toMatchObject({ username: ACCOUNT, loginType: 'wif' });
    await expect(notice(page)).toHaveCount(0);

    await voteWithoutKeyPrompt(page, broadcast);
    await expect(keyProtection(page)).toHaveCount(0);
    expect(requestsWithKey).toEqual([]);
  });

  test('CONDENSER-LOGIN-12 — signed in another way after a failure, signing out asks about the key and leaves none', async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    await giveKeyRole(page, () => 'posting');
    await page.route('**/api/auth/challenge', (route) => route.fulfill({ status: 503, body: 'Service Unavailable' }), {
      times: 1
    });
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);
    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-continue').click();
    await expect(notice(page).getByTestId('condenser-login-failed')).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await notice(page).getByTestId('condenser-login-dismiss').click();

    await signInWithTypedKey(page);
    await expect(keyProtection(page)).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await keyProtection(page).getByTestId('key-protection-not-now').click();
    const profileMenu = new ProfileUserMenu(page);
    await clickUntilOpen(new HomePage(page).profileAvatarButton, profileMenu.profileMenuContent);
    await profileMenu.logoutLink.click();
    await expect(profileMenu.leaveSavedKeyDialog).toContainText(`@${ACCOUNT}`);
    const loggedOut = page.waitForResponse('**/api/auth/logout');
    await profileMenu.leaveSavedKeyDialog.getByTestId('leave-saved-key-forget').click();
    await loggedOut;

    await expect(new HomePage(page).loginBtn).toBeVisible();
    await expect.poll(() => entriesWithKey(page)).toEqual([]);
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-13 — the notice closes once it is answered in another tab', async ({ page, context }) => {
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);
    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    const otherTab = await context.newPage();
    await openPage(otherTab);
    await expect(notice(otherTab)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });

    await notice(otherTab).getByTestId('condenser-login-forget').click();
    await expect(notice(page)).toBeVisible();
    await forgetDialog(otherTab).getByTestId('forget-saved-key-confirm').click();

    await expect(notice(page)).toHaveCount(0);
    expect(await entriesWithKey(page)).toEqual([]);
  });

  test('CONDENSER-LOGIN-14 — a key no longer the account’s signs nobody in; closing the key prompt is "Not now"', async ({
    page
  }) => {
    await giveKeyRole(page, () => null);
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    const authRequests = recordAuthRequests(page);
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-continue').click();
    const keyPrompt = new LoginForm(page);
    await expect(keyPrompt.keyPromptReason).toHaveText(
      enSmartSigner.broadcast_error.remembered_posting_key_not_authorized,
      { timeout: SIGN_IN_TIMEOUT_MS }
    );
    await keyPrompt.postingPrivateKeyCancelButton.click();

    await expect(keyPrompt.enterYourPasswordForm).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);
    expect(authRequests).toEqual(['/api/auth/challenge']);
    expect(await entriesWithKey(page)).toEqual([KEPT_LOGIN]);
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-15 — a login of another account found in another tab is asked about there; the first one’s key stays saved', async ({
    page,
    context
  }) => {
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);
    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    const otherTab = await context.newPage();
    await plantCondenserLogin(otherTab, condenserEntry('none', true, OTHER_ACCOUNT));
    await openPage(otherTab);

    await expect(notice(otherTab).getByRole('heading')).toHaveText(`Continue as @${OTHER_ACCOUNT}?`, {
      timeout: TIMEOUTS.HYDRATION
    });
    await expect(notice(page)).toHaveCount(0);
    await notice(otherTab).getByTestId('condenser-login-dismiss').click();
    await expect(notice(otherTab)).toHaveCount(0);

    expect(await entriesWithKey(page)).toEqual([SAVED_POSTING_KEY]);
    await openPage(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('CONDENSER-LOGIN-16 — the account’s key typed into the key prompt signs in and votes, and the saved one goes', async ({
    page
  }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await answerSignedInFeed(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await plantCondenserLogin(page, condenserEntry(STRANGER_WIF, false));
    await openPage(page, '/trending');

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('condenser-login-continue').click();
    const keyPrompt = new LoginForm(page);
    await expect(keyPrompt.keyPromptReason).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await keyPrompt.postingPrivateKeyInput.fill(FIXTURE_POSTING_WIF);
    await keyPrompt.rememberKeyForTabCheckbox.check();
    await keyPrompt.postingPrivateKeySubmitButton.click();

    await expect.poll(() => storedUser(page), { timeout: SIGN_IN_TIMEOUT_MS }).toMatchObject({
      username: ACCOUNT,
      loginType: 'wif'
    });
    await expect(notice(page)).toHaveCount(0);
    const savedKeys = await page.evaluate(
      (entries) => entries.filter((entry) => window.localStorage.getItem(entry) !== null),
      [KEPT_LOGIN, SAVED_POSTING_KEY]
    );
    expect(savedKeys).toEqual([]);

    await voteWithoutKeyPrompt(page, broadcast);
  });
});
