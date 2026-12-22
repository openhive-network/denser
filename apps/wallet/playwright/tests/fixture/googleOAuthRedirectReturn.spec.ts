import type { Server } from 'node:http';
import { test, expect, type Page, type Request } from '@playwright/test';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';
import { WALLET_BASE_PATH } from '../support/basePath';
import { STUB_ACCOUNT, startWalletApiStub } from '../support/walletApiStub';

/**
 * A Google Drive sign-in that comes back by redirect (Safari's flow): Google's callback page
 * (`/api/google-drive/callback`) has stored the code and the account in sessionStorage and sends
 * the browser back with `?google_auth=pending`. The wallet continues that sign-in at once: it
 * exchanges the stored code with the callback's redirect URI, drops the query parameter and the
 * stored code, and opens the account's Google Drive wallet. With Google Drive sign-in off the page
 * does none of that.
 *
 * Google is stubbed as in googleDriveSessionEnded.spec.ts: a client ID appended to `__ENV.js`,
 * `window.google` present, the code exchange answered by the test with an access token. The Drive
 * holds no wallet, the one Drive answer a fixture can give without wax's encrypted wallet file, so
 * the continued sign-in ends at the "Wallet Not Found" dialog for that account rather than signed
 * in. Reads come from the stub node.
 */

const HYDRATION_TIMEOUT = 30_000;
// The sign-in loads the signing stack (wax) first
const SIGN_IN_TIMEOUT_MS = 30_000;
const GOOGLE_CLIENT_ID = 'fixture-client.apps.googleusercontent.com';
const AUTHORIZATION_CODE = 'redirect-authorization-code';
const PAGE_PATH = `${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`;
const TOKEN_EXCHANGE = '**/api/google-drive/auth';
const CALLBACK_PATH = `${WALLET_BASE_PATH}/api/google-drive/callback`;
// google-oauth-constants.ts
const OAUTH_CODE_KEY = 'google_oauth_code';
const EN = enSmartSigner;

let stub: Server;

test.use({ bypassCSP: true });

test.beforeAll(async () => {
  stub = await startWalletApiStub();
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

/** Appends `settings` to the wallet's `__ENV.js` */
async function configureWallet(page: Page, settings: Record<string, string>): Promise<void> {
  await page.route('**/__ENV.js?*', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const assignments = Object.entries(settings).map(
      ([name, value]) => `window.__ENV.${name} = ${JSON.stringify(value)};`
    );
    await route.fulfill({ response, body: [body, ...assignments].join('\n') });
  });
}

/** Stubs Google; returns the code exchanges the page sent */
async function stubGoogle(page: Page): Promise<Request[]> {
  const exchanges: Request[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/api/google-drive/auth')) exchanges.push(request);
  });
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route(TOKEN_EXCHANGE, (route) => route.fulfill({ json: { accessToken: 'access-token' } }));
  // A Google Drive without the wallet
  await page.route('https://www.googleapis.com/**', (route) => route.fulfill({ json: { files: [] } }));
  await page.addInitScript(() => {
    Reflect.set(window, 'google', {
      accounts: { oauth2: { initCodeClient: () => ({ requestCode: () => undefined }) } }
    });
  });
  return exchanges;
}

/** Returns to the page from Google's callback, which stored the code and the account in this tab */
async function returnFromGoogle(page: Page): Promise<void> {
  await page.goto(PAGE_PATH);
  await page.evaluate(
    ({ code, username }) => {
      sessionStorage.setItem('google_oauth_code', code);
      sessionStorage.setItem('google_oauth_username', username);
      sessionStorage.setItem('google_oauth_keyType', 'posting');
      sessionStorage.setItem('google_oauth_timestamp', Date.now().toString());
    },
    { code: AUTHORIZATION_CODE, username: STUB_ACCOUNT }
  );
  await page.goto(`${PAGE_PATH}?google_auth=pending`);
}

const storedCode = (page: Page): Promise<string | null> =>
  page.evaluate((key) => sessionStorage.getItem(key), OAUTH_CODE_KEY);

test.describe('Google Drive sign-in — return by redirect', () => {
  test('WALLET-GOOGLE-REDIRECT-01 — the return continues the sign-in and drops the parameter and the stored code', async ({
    page
  }) => {
    await configureWallet(page, { REACT_APP_GOOGLE_DRIVE_CLIENT_ID: GOOGLE_CLIENT_ID });
    const exchanges = await stubGoogle(page);

    await returnFromGoogle(page);

    await expect(page.getByRole('dialog', { name: EN.google_drive_error.wallet_not_found_title })).toBeVisible({
      timeout: SIGN_IN_TIMEOUT_MS
    });
    expect(exchanges).toHaveLength(1);
    expect(exchanges[0].postDataJSON()).toMatchObject({
      code: AUTHORIZATION_CODE,
      redirectUri: `${new URL(page.url()).origin}${CALLBACK_PATH}`
    });
    expect(new URL(page.url()).searchParams.has('google_auth')).toBe(false);
    expect(await storedCode(page)).toBeNull();
  });

  test('WALLET-GOOGLE-REDIRECT-02 — with Google Drive sign-in off the return does nothing', async ({ page }) => {
    await configureWallet(page, {
      REACT_APP_GOOGLE_DRIVE_CLIENT_ID: GOOGLE_CLIENT_ID,
      REACT_APP_GOOGLE_DRIVE_ENABLED: 'no'
    });
    const exchanges = await stubGoogle(page);

    await returnFromGoogle(page);

    await expect(page.getByRole('button', { name: 'Login', exact: true }).first()).toBeVisible({
      timeout: HYDRATION_TIMEOUT
    });
    await page.waitForLoadState('networkidle');
    expect(exchanges).toHaveLength(0);
    expect(new URL(page.url()).searchParams.get('google_auth')).toBe('pending');
    expect(await storedCode(page)).toBe(AUTHORIZATION_CODE);
  });
});
