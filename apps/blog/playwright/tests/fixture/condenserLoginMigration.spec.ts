import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { FIXTURE_POSTING_WIF } from '../support/fixture-auth/constants';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import {
  ACCOUNT,
  PAGE_WITH_HEADER,
  SAFE_STORAGE_PASSWORD,
  SIGN_IN_TIMEOUT_MS,
  answerKeyReferences,
  giveKeyRole
} from '../support/safeStorageContext';
import { TIMEOUTS } from '../support/constants';

/**
 * A login Condenser saved on the device (its hex-encoded `autopost2` entry) is taken over once: the
 * entry is removed on the first page load, before any request, and the user is asked "Continue as
 * @name?". Nothing is signed, and no extension asked, before the user accepts; the posting key is
 * then kept as chosen in the notice, as the WIF sign-in keeps an entered key. A failed sign-in is not
 * tried again on the next page load.
 *
 *   CONDENSER-LOGIN-01 – no Condenser entry: no notice
 *   CONDENSER-LOGIN-02 – the entry is gone on the first load, nothing asked before accepting; a 503
 *                        challenge fails the sign-in, and the next load sends no login request
 *   CONDENSER-LOGIN-03 – a Keychain login asks Keychain nothing until accepted; "Not now" ends it
 *   CONDENSER-LOGIN-04 – "Remember for this tab" signs in with the key, writing no key to storage
 *   CONDENSER-LOGIN-05 – "Remember on this device (Safe Storage)" imports the key into safe storage,
 *                        and the session, after a reload too, signs through it
 *
 * Fixtures: reuses `accountSwitchLogout`, whose page is anonymous until it signs in, and its WIF
 * sign-in of ACCOUNT, whose recorded posting authority is answered with FIXTURE_POSTING_WIF's key.
 * The server's own check of a sign-in (`verify_authority` of a transaction holding a random
 * challenge) cannot be recorded: `/api/auth/login` is answered in the browser as the server does.
 */

test.use({ fixtureTestName: 'accountSwitchLogout' });

const KEYCHAIN_CALLS_GLOBAL = '__condenserKeychainCalls';
const AUTH_REQUESTS = /\/api\/auth\/(challenge|login)$/;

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

const condenserKeys = (page: Page) =>
  page.evaluate(() => ['autopost2', 'autopost', 'saveLogin'].filter((key) => window.localStorage.getItem(key) !== null));

const storedUser = (page: Page): Promise<{ username?: string; loginType?: string }> =>
  page.evaluate(() => JSON.parse(window.localStorage.getItem('user') || '{}'));

async function openPage(page: Page): Promise<void> {
  await page.goto(PAGE_WITH_HEADER, { waitUntil: 'domcontentloaded' });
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

  test('CONDENSER-LOGIN-04 — "Remember for this tab" signs in with the key and writes no key to storage', async ({
    page
  }) => {
    // The key is FIXTURE_POSTING_WIF, answered as the account's posting key
    await installBroadcastInterceptor(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('remember-key-tab').check();
    await notice(page).getByTestId('condenser-login-continue').click();

    await expect(notice(page)).toHaveCount(0, { timeout: SIGN_IN_TIMEOUT_MS });
    await expect.poll(() => storedUser(page), { timeout: SIGN_IN_TIMEOUT_MS }).toMatchObject({
      username: ACCOUNT,
      loginType: 'wif'
    });
    await expect(new HomePage(page).profileAvatarButton).toBeVisible();
    const storedKeys = await page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith('wif.')));
    expect(storedKeys).toEqual([]);
  });

  test('CONDENSER-LOGIN-05 — "Remember on this device (Safe Storage)" keeps the key in safe storage', async ({ page }) => {
    await installBroadcastInterceptor(page);
    await answerSignIn(page);
    await giveKeyRole(page, () => 'posting');
    await answerKeyReferences(page);
    await plantCondenserLogin(page, condenserEntry(FIXTURE_POSTING_WIF, false));
    await openPage(page);

    await expect(notice(page)).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    await notice(page).getByTestId('remember-key-device').check();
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
  });
});
