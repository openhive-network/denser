import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { TIMEOUTS } from '../support/constants';
import type { User } from '@smart-signer/types/common';

/**
 * Each sign-in method has a setting (`REACT_APP_<METHOD>_ENABLED`): a method that is off is not in
 * the login dialog, and a session stored with it reads as signed out. Peak Vault is off unless its
 * setting turns it on; the fixture server turns it on for the Peak Vault specs, so these specs set
 * the deployment's values in the `__ENV.js` the browser reads them from.
 *
 *   SIGN-IN-METHODS-01 – Peak Vault unset: with its extension present, offered nowhere in the dialog
 *   SIGN-IN-METHODS-02 – Keychain off: absent with its extension present, the other methods stay
 *   SIGN-IN-METHODS-03 – safe storage off: the dialog opens on the other methods, which take the account name
 *   SIGN-IN-METHODS-04 – every method off: the dialog says signing in is not available
 *   SIGN-IN-METHODS-05 – a stored Peak Vault session loads signed out with Peak Vault unset
 *   SIGN-IN-METHODS-06 – a stored Keychain session loads signed out with Keychain off
 *
 * Fixtures: reuses `accountSwitchLogout`, whose page is anonymous until it signs in.
 */

test.use({ fixtureTestName: 'accountSwitchLogout' });

const USERNAME = 'gtg';
// A page with the site header but no feed, to keep the recording small
const PAGE_WITH_HEADER = '/faq.html';
const EXTENSION_CALLS_GLOBAL = '__signInMethodsExtensionCalls';
const EVERY_METHOD_OFF = {
  SAFE_STORAGE_ENABLED: 'no',
  KEYCHAIN_ENABLED: 'no',
  PEAKVAULT_ENABLED: 'no',
  METAMASK_ENABLED: 'no',
  WIF_ENABLED: 'no',
  GOOGLE_DRIVE_ENABLED: 'no',
  HIVEAUTH_ENABLED: 'no',
  PASSKEY_SIGNERS: '[]'
};

/** Sets the deployment's settings (`REACT_APP_<key>`; undefined unsets one) as the browser reads them from __ENV.js. */
async function configureSettings(page: Page, settings: Record<string, string | undefined>): Promise<void> {
  const assignments = Object.entries(settings)
    .map(([key, value]) =>
      value === undefined
        ? `delete window.__ENV.REACT_APP_${key};`
        : `window.__ENV.REACT_APP_${key} = ${JSON.stringify(value)};`
    )
    .join('\n');
  await page.route('**/__ENV.js*', async (route) => {
    const response = await route.fetch();
    return route.fulfill({ response, body: `${await response.text()}\n${assignments}` });
  });
}

/** Stubs of Keychain and Peak Vault that record every call made to them. */
async function installExtensionStubs(page: Page): Promise<void> {
  await page.addInitScript((callsGlobal) => {
    const calls: string[] = [];
    Reflect.set(window, callsGlobal, calls);
    const METHODS = ['requestSignBuffer', 'requestSignTx', 'requestBroadcast', 'requestEncodeMessage', 'requestVerifyKey'];
    const recorder = (name: string) =>
      Object.fromEntries(METHODS.map((method) => [method, () => void calls.push(`${name}.${method}`)]));
    Reflect.set(window, 'hive_keychain', recorder('hive_keychain'));
    Reflect.set(window, 'peakvault', recorder('peakvault'));
  }, EXTENSION_CALLS_GLOBAL);
}

const extensionCalls = (page: Page): Promise<string[]> =>
  page.evaluate((callsGlobal) => Reflect.get(window, callsGlobal), EXTENSION_CALLS_GLOBAL);

/** Stores `loginType`'s session of USERNAME, as a sign-in with it did, before the page loads. */
async function storeSession(page: Page, loginType: string): Promise<void> {
  const user = {
    isLoggedIn: true,
    username: USERNAME,
    avatarUrl: '',
    loginType,
    keyType: 'posting',
    authenticateOnBackend: false,
    chatAuthToken: '',
    oauthConsent: {},
    strict: false
  };
  await page.addInitScript((userJson) => {
    if (sessionStorage.getItem('sessionPlanted')) return;
    sessionStorage.setItem('sessionPlanted', '1');
    window.localStorage.setItem('user', userJson);
    window.localStorage.setItem('accounts', JSON.stringify([JSON.parse(userJson)]));
  }, JSON.stringify(user));
}

async function openLoginDialog(page: Page): Promise<LoginForm> {
  const homePage = new HomePage(page);
  const loginForm = new LoginForm(page);
  await page.goto(PAGE_WITH_HEADER, { waitUntil: 'domcontentloaded' });
  await expect(homePage.loginBtn).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  await homePage.loginBtn.click();
  await expect(loginForm.loginDialog).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  return loginForm;
}

async function readStoredUser(page: Page): Promise<Partial<User>> {
  return page.evaluate(() => JSON.parse(window.localStorage.getItem('user') || '{}'));
}

/** Loads a page with `loginType`'s session stored and `settings` set: it reads signed out, its stored user is cleared, no extension is asked. */
async function expectStoredSessionSignedOut(
  page: Page,
  loginType: string,
  settings: Record<string, string | undefined>
): Promise<void> {
  await configureSettings(page, settings);
  await installExtensionStubs(page);
  await storeSession(page, loginType);
  const homePage = new HomePage(page);

  await page.goto(PAGE_WITH_HEADER, { waitUntil: 'domcontentloaded' });

  await expect(homePage.loginBtn).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  await expect.poll(() => readStoredUser(page)).toMatchObject({ isLoggedIn: false });
  expect(await extensionCalls(page)).toEqual([]);
}

test.describe('Sign-in method settings', () => {
  test('SIGN-IN-METHODS-01 — Peak Vault unset is offered nowhere, also with its extension present', async ({ page }) => {
    await configureSettings(page, { PEAKVAULT_ENABLED: undefined });
    await installExtensionStubs(page);
    const loginForm = await openLoginDialog(page);

    await expect(page.getByTestId('extension-sign-in-keychain-button')).toBeVisible();
    await expect(page.getByTestId('extension-sign-in-peakvault-button')).toHaveCount(0);

    await loginForm.otherSignInOptionsButton.click();
    await expect(loginForm.hiveKeychainExtensionButton).toBeVisible();
    for (const testId of ['metamask-extension-button', 'google-button', 'sign-in-with-wif-button', 'hive-auth-button']) {
      await expect(page.getByTestId(testId)).toBeVisible();
    }
    await expect(page.getByTestId('peakvault-extension-button')).toHaveCount(0);
  });

  test('SIGN-IN-METHODS-02 — Keychain off is absent with its extension present, the others stay', async ({ page }) => {
    await configureSettings(page, { KEYCHAIN_ENABLED: 'no', PEAKVAULT_ENABLED: 'yes' });
    await installExtensionStubs(page);
    const loginForm = await openLoginDialog(page);

    await expect(page.getByTestId('extension-sign-in-peakvault-button')).toBeVisible();
    await expect(page.getByTestId('extension-sign-in-keychain-button')).toHaveCount(0);

    await loginForm.otherSignInOptionsButton.click();
    await expect(page.getByTestId('peakvault-extension-button')).toBeVisible();
    await expect(loginForm.hiveKeychainExtensionButton).toHaveCount(0);
    await expect(loginForm.signInWithWifButton).toBeVisible();
  });

  test('SIGN-IN-METHODS-03 — safe storage off opens on the other methods, which take the account name', async ({
    page
  }) => {
    await configureSettings(page, { SAFE_STORAGE_ENABLED: 'no' });
    const loginForm = await openLoginDialog(page);

    await expect(loginForm.otherSignInOptionsUsernameInput).toBeVisible();
    await expect(loginForm.usernameInput).toHaveCount(0);
    await expect(loginForm.goBackButton).toHaveCount(0);

    await loginForm.otherSignInOptionsUsernameInput.fill(USERNAME);
    await expect(loginForm.signInWithWifButton).toBeEnabled();
  });

  test('SIGN-IN-METHODS-04 — with every method off the dialog says signing in is not available', async ({ page }) => {
    await configureSettings(page, EVERY_METHOD_OFF);
    await installExtensionStubs(page);
    const loginForm = await openLoginDialog(page);

    await expect(page.getByTestId('sign-in-unavailable')).toBeVisible();
    await expect(loginForm.usernameInput).toHaveCount(0);
    await expect(loginForm.otherSignInOptionsUsernameInput).toHaveCount(0);
  });

  test('SIGN-IN-METHODS-05 — a stored Peak Vault session loads signed out with Peak Vault unset', async ({ page }) => {
    await expectStoredSessionSignedOut(page, 'peakvault', { PEAKVAULT_ENABLED: undefined });
  });

  test('SIGN-IN-METHODS-06 — a stored Keychain session loads signed out with Keychain off', async ({ page }) => {
    await expectStoredSessionSignedOut(page, 'keychain', { KEYCHAIN_ENABLED: 'no' });
  });
});
