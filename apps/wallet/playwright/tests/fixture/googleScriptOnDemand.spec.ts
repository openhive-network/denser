import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { LoginForm } from '../support/pages/loginForm';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { STUB_ACCOUNT, startWalletApiStub } from '../support/walletApiStub';

/**
 * The wallet loads Google Identity Services as the blog does (`lib/google-identity-script.ts`): not
 * with its pages, only once the sign-in dialog's other options offer Google Drive, and never while
 * `GOOGLE_DRIVE_ENABLED` switches Google Drive sign-in off.
 *
 * Google is stubbed as in the blog's loginPageGoogleScript.spec.ts: a client ID appended to
 * `__ENV.js`, the script requests answered with a stand-in and counted. The fixture build's CSP,
 * configured without Google, is bypassed for that. Reads come from the stub node.
 */

const HYDRATION_TIMEOUT = 30_000;
const GOOGLE_CLIENT_ID = 'fixture-client.apps.googleusercontent.com';
// Defines what the Google Drive signer calls
const GOOGLE_SCRIPT_STUB =
  'window.google = { accounts: { oauth2: { initCodeClient: () => ({ requestCode() {} }) } } };';
const PAGES = [`${WALLET_BASE_PATH}`, `${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`];

let stub: Server;

test.use({ bypassCSP: true });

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

/** Configures the app with a Google client ID and `settings` (`REACT_APP_<key>`); returns the count of requests to Google */
async function configureGoogle(page: Page, settings: Record<string, string> = {}): Promise<() => number> {
  let googleRequests = 0;
  const assignments = Object.entries({ GOOGLE_DRIVE_CLIENT_ID: GOOGLE_CLIENT_ID, ...settings })
    .map(([key, value]) => `window.__ENV.REACT_APP_${key} = ${JSON.stringify(value)};`)
    .join('\n');
  await page.route('**/__ENV.js?*', async (route) => {
    const response = await route.fetch();
    return route.fulfill({ response, body: `${await response.text()}\n${assignments}` });
  });
  await page.route('https://accounts.google.com/**', (route) => {
    googleRequests += 1;
    return route.fulfill({ contentType: 'text/javascript', body: GOOGLE_SCRIPT_STUB });
  });
  return () => googleRequests;
}

const loginButton = (page: Page) => page.getByRole('button', { name: 'Login', exact: true });

/** Waits past the browser's idle time, when a lazily loaded script (`next/script`'s `lazyOnload`) would have been requested */
async function waitForIdle(page: Page): Promise<void> {
  for (let idle = 0; idle < 2; idle += 1) {
    await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve(), { timeout: 2000 })));
  }
}

/** Loads `path` until hydrated and idle */
async function loadPage(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('load');
  await expect(loginButton(page)).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  await waitForIdle(page);
}

async function openOtherSignInOptions(page: Page): Promise<void> {
  const loginForm = new LoginForm(page);
  await expect(async () => {
    await loginButton(page).click();
    await expect(loginForm.loginDialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
  await expect(loginForm.usernameInput).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  await loginForm.usernameInput.fill(STUB_ACCOUNT);
  await loginForm.otherSignInOptionsButton.click();
  await expect(loginForm.hiveAuthButton).toBeVisible();
}

test.describe('Google script on demand', () => {
  test('WALLET-GSI-01 — with Google Drive on, pages do not load the script; the dialog\'s other options load it once', async ({
    page
  }) => {
    const googleRequests = await configureGoogle(page);

    for (const path of PAGES) {
      await loadPage(page, path);
      expect(googleRequests(), path).toBe(0);
    }

    await openOtherSignInOptions(page);
    await expect(page.getByTestId('google-button')).toBeEnabled();
    await expect.poll(googleRequests).toBe(1);
  });

  test('WALLET-GSI-02 — with Google Drive switched off, neither the pages nor the dialog load the script', async ({
    page
  }) => {
    const googleRequests = await configureGoogle(page, { GOOGLE_DRIVE_ENABLED: 'no' });

    for (const path of PAGES) {
      await loadPage(page, path);
      expect(googleRequests(), path).toBe(0);
    }

    await openOtherSignInOptions(page);
    await expect(page.getByTestId('google-button')).toHaveCount(0);
    await waitForIdle(page);
    expect(googleRequests()).toBe(0);
  });
});
