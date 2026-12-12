import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { LoginForm } from '../support/pages/loginForm';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub } from '../support/walletApiStub';
import type { User } from '@smart-signer/types/common';

/**
 * Each sign-in method has a setting (`REACT_APP_<METHOD>_ENABLED`): a method that is off is not in
 * the login dialog, and a session stored with it reads as signed out. Peak Vault is off unless its
 * setting turns it on; the fixture server turns it on for the Peak Vault specs, so these specs set
 * the deployment's values in the `__ENV.js` the browser reads them from. Reads come from the stub node.
 */

const HYDRATION_TIMEOUT = 30_000;
const EXTENSION_CALLS_GLOBAL = '__signInMethodsExtensionCalls';
const EVERY_METHOD_OFF = {
  SAFE_STORAGE_ENABLED: 'no',
  KEYCHAIN_ENABLED: 'no',
  PEAKVAULT_ENABLED: 'no',
  METAMASK_ENABLED: 'no',
  WIF_ENABLED: 'no',
  GOOGLE_DRIVE_ENABLED: 'no',
  HIVEAUTH_ENABLED: 'no'
};

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(FIXTURE_API_PORT);
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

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

const loginButton = (page: Page) => page.getByRole('button', { name: 'Login', exact: true });

async function openLoginDialog(page: Page): Promise<LoginForm> {
  const loginForm = new LoginForm(page);
  await page.goto(`${WALLET_BASE_PATH}/market`);
  await expect(async () => {
    await loginButton(page).click();
    await expect(loginForm.loginDialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
  return loginForm;
}

async function readStoredUser(page: Page): Promise<Partial<User>> {
  return page.evaluate(() => JSON.parse(window.localStorage.getItem('user') || '{}'));
}

/** Loads a page with `loginType`'s session stored and `settings` set: it reads signed out, its stored user is cleared, no extension is asked. */
async function expectStoredSessionSignedOut(
  page: Page,
  loginType: 'keychain' | 'peakvault',
  settings: Record<string, string | undefined>
): Promise<void> {
  await configureSettings(page, settings);
  await installExtensionStubs(page);
  await logInAsStubAccount(page, { loginType });

  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);

  await expect(loginButton(page)).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  await expect.poll(() => readStoredUser(page)).toMatchObject({ isLoggedIn: false });
  expect(await extensionCalls(page)).toEqual([]);
}

test.describe('Sign-in method settings', () => {
  test('WALLET-SIGN-IN-METHODS-01 — Peak Vault unset is offered nowhere, also with its extension present', async ({
    page
  }) => {
    await configureSettings(page, { PEAKVAULT_ENABLED: undefined });
    await installExtensionStubs(page);
    const loginForm = await openLoginDialog(page);

    await expect(page.getByTestId('extension-sign-in-keychain-button')).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await expect(page.getByTestId('extension-sign-in-peakvault-button')).toHaveCount(0);

    await loginForm.otherSignInOptionsButton.click();
    await expect(loginForm.hiveKeychainExtensionButton).toBeVisible();
    for (const testId of ['metamask-extension-button', 'google-button', 'sign-in-with-wif-button', 'hive-auth-button']) {
      await expect(page.getByTestId(testId)).toBeVisible();
    }
    await expect(page.getByTestId('peakvault-extension-button')).toHaveCount(0);
  });

  test('WALLET-SIGN-IN-METHODS-02 — with every method off the dialog says signing in is not available', async ({
    page
  }) => {
    await configureSettings(page, EVERY_METHOD_OFF);
    const loginForm = await openLoginDialog(page);

    await expect(page.getByTestId('sign-in-unavailable')).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await expect(loginForm.usernameInput).toHaveCount(0);
  });

  test('WALLET-SIGN-IN-METHODS-03 — a stored Peak Vault session loads signed out with Peak Vault unset', async ({
    page
  }) => {
    await expectStoredSessionSignedOut(page, 'peakvault', { PEAKVAULT_ENABLED: undefined });
  });

  test('WALLET-SIGN-IN-METHODS-04 — a stored Keychain session loads signed out with Keychain off', async ({ page }) => {
    await expectStoredSessionSignedOut(page, 'keychain', { KEYCHAIN_ENABLED: 'no' });
  });
});
