import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';
import { WALLET_BASE_PATH } from '../support/basePath';
import { installBroadcastInterceptor } from '../support/broadcastInterceptor';
import { naiAsset } from '../support/walletOperations';
import { STUB_ACCOUNT, fullAccount, logInAsStubAccount, startWalletApiStub } from '../support/walletApiStub';

/**
 * The wallet with Google Drive turned on, signed in with it while the server session has ended
 * (there is none): redeeming rewards gets no token from the refresh route, asks for Google's
 * consent once, and the code exchange, refused, is sent again after the signer fetched a login
 * challenge. That one is refused too, so the new sign-in fails: the claim stops with the message to
 * sign in again, whose action opens the sign-in dialog for the account, and nothing is broadcast.
 *
 * Google is stubbed as in the blog's loginGoogleWalletNotFound.spec.ts: a client ID appended to
 * `__ENV.js`, `window.google` granting consent at once and counting it, the code exchange answered
 * by the test. The refresh reaches the wallet's own route. Reads come from the stub node.
 */

const HYDRATION_TIMEOUT = 30_000;
// The claim loads the signing stack (wax) first
const SIGN_TIMEOUT_MS = 30_000;
const GOOGLE_CLIENT_ID = 'fixture-client.apps.googleusercontent.com';
const CONSENT_REQUESTS_GLOBAL = '__googleConsentRequests';
const FORBIDDEN = 403;
const EN = enSmartSigner;

let stub: Server;

test.use({ bypassCSP: true });

test.beforeAll(async () => {
  stub = await startWalletApiStub(undefined, {
    'database_api.find_accounts': ({ accounts = [] }) => ({
      accounts: accounts.map((name) =>
        fullAccount({ name, reward_hbd_balance: naiAsset('0.567 HBD'), reward_vesting_hive: naiAsset('0.000 HIVE') })
      )
    })
  });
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

/** Stubs Google, refusing every code exchange; returns the paths of the token and challenge requests */
async function stubGoogle(page: Page): Promise<string[]> {
  const paths: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    const match = /\/api\/(google-drive\/(refresh|auth)|auth\/(challenge|login))$/.exec(pathname);
    if (match) paths.push(match[1]);
  });
  await page.route('**/__ENV.js?*', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      body: `${body}\nwindow.__ENV.REACT_APP_GOOGLE_DRIVE_CLIENT_ID = ${JSON.stringify(GOOGLE_CLIENT_ID)};`
    });
  });
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/google-drive/auth', (route) => route.fulfill({ status: FORBIDDEN, json: { error: 'Forbidden' } }));
  await page.addInitScript(
    ({ requestsGlobal, username }) => {
      window.localStorage.setItem(`google_refresh_token.${username}`, 'refresh-token');
      Reflect.set(window, requestsGlobal, 0);
      Reflect.set(window, 'google', {
        accounts: {
          oauth2: {
            initCodeClient: (config: { callback: (response: { code: string }) => void }) => ({
              requestCode: () => {
                Reflect.set(window, requestsGlobal, Reflect.get(window, requestsGlobal) + 1);
                config.callback({ code: 'authorization-code' });
              }
            })
          }
        }
      });
    },
    { requestsGlobal: CONSENT_REQUESTS_GLOBAL, username: STUB_ACCOUNT }
  );
  return paths;
}

const consentRequests = (page: Page): Promise<number> =>
  page.evaluate((requestsGlobal) => Reflect.get(window, requestsGlobal), CONSENT_REQUESTS_GLOBAL);

test.describe('Google Drive sign-in — server session ended', () => {
  test('WALLET-GDRIVE-SESSION-01 — a claim whose new sign-in fails asks to sign in again and sends nothing', async ({
    page
  }) => {
    const paths = await stubGoogle(page);
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, { loginType: 'google', keyType: 'posting', authenticateOnBackend: true });
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);

    await page
      .getByRole('button', { name: 'Redeem Rewards (Transfer To Balance)' })
      .click({ timeout: HYDRATION_TIMEOUT });

    const message = page.getByTestId('google-drive-session-ended-message');
    await expect(message).toHaveText(EN.broadcast_error.google_drive_session_ended, { timeout: SIGN_TIMEOUT_MS });
    await expect(page.getByText('Failed to exchange code for tokens')).toHaveCount(0);
    expect(paths).toEqual(['google-drive/refresh', 'google-drive/auth', 'auth/challenge', 'google-drive/auth']);
    expect(await consentRequests(page)).toBe(1);
    expect(broadcasts.calls).toHaveLength(0);

    await page.getByTestId('sign-in-again-toast-action').click();
    await expect(page.getByTestId('username-input')).toHaveValue(STUB_ACCOUNT);
  });
});
