import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import { FIXTURE_COOKIE_NAME } from '../support/fixture-auth/constants';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { VOTER, gotoTrendingLoggedIn } from '../support/postVotingContext';
import { LoginType } from '@smart-signer/types/common';
import enSmartSigner from '@smart-signer/locales/en/smart-signer.json';

/**
 * Signed in with Google Drive, after the server session ended (its cookie removed): the token
 * refresh is refused, the vote asks for Google's consent, and the code exchange, refused too, is
 * sent again once the signer fetched a login challenge, as a Google Drive sign-in does. Here the
 * second exchange is refused as well, so the new sign-in fails: the vote stops with the message
 * to sign in again, whose action opens the sign-in dialog for the account, and nothing is sent.
 * Consent given with a Google account whose Drive holds no wallet stops the same way, rather than
 * signing in from another account's Drive.
 * The routes keep refusing a request from another site.
 *
 * Google is stubbed as in loginGoogleWalletNotFound.spec.ts. The token refresh reaches the app's
 * own route, which answers without a session; the code exchange is answered by the test.
 *
 * Fixtures: reuses `postVoting` (the trending page of the voter).
 */

test.use({ fixtureTestName: 'postVoting', authenticatedUser: { loginType: LoginType.google, authenticateOnBackend: true }, bypassCSP: true });

const GOOGLE_CLIENT_ID = 'fixture-client.apps.googleusercontent.com';
const CONSENT_REQUESTS_GLOBAL = '__googleConsentRequests';
// The vote loads the signing stack (wax) first
const SIGN_TIMEOUT_MS = 30_000;
const OK = 200;
const FORBIDDEN = 403;
const EN = enSmartSigner;

/** The requests a page sent to the app's Google Drive and login challenge routes, by path */
interface RouteRequests {
  paths: string[];
}

/** `exchangeAnswers`: the code exchange's answers in turn, the last one repeated */
async function stubGoogle(page: Page, exchangeAnswers: number[] = [FORBIDDEN]): Promise<RouteRequests> {
  const requests: RouteRequests = { paths: [] };
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (/\/api\/(google-drive\/(refresh|auth)|auth\/(challenge|login))$/.test(pathname)) requests.paths.push(pathname);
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
  const answers = [...exchangeAnswers];
  await page.route('**/api/google-drive/auth', (route) => {
    const status = answers.length > 1 ? answers.shift() : answers[0];
    return status === OK
      ? route.fulfill({ json: { accessToken: 'access-token' } })
      : route.fulfill({ status, json: { error: 'Forbidden' } });
  });
  // A Google Drive without the wallet
  await page.route('https://www.googleapis.com/**', (route) => route.fulfill({ json: { files: [] } }));
  await page.addInitScript((requestsGlobal) => {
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
  }, CONSENT_REQUESTS_GLOBAL);
  return requests;
}

const consentRequests = (page: Page): Promise<number> =>
  page.evaluate((requestsGlobal) => Reflect.get(window, requestsGlobal), CONSENT_REQUESTS_GLOBAL);

test.describe('Google Drive sign-in — server session ended', () => {
  test.beforeEach(async ({ context }) => {
    await context.clearCookies({ name: FIXTURE_COOKIE_NAME });
    await context.addInitScript((username) => {
      window.localStorage.setItem(`google_refresh_token.${username}`, 'refresh-token');
    }, VOTER);
  });

  test('GDRIVE-SESSION-01 — a vote whose new sign-in fails asks to sign in again and sends nothing', async ({ page }) => {
    const requests = await stubGoogle(page);
    const broadcast = await installBroadcastInterceptor(page);
    await gotoTrendingLoggedIn(page);

    await new HomePage(page).getFirstPostUpvoteButton.click();

    const message = page.getByTestId('google-drive-session-ended-message');
    await expect(message).toHaveText(EN.broadcast_error.google_drive_session_ended, { timeout: SIGN_TIMEOUT_MS });
    await expect(page.getByText('Failed to exchange code for tokens')).toHaveCount(0);
    expect(requests.paths.map((path) => path.replace(/^.*\/api\//, ''))).toEqual([
      'google-drive/refresh',
      'google-drive/auth',
      'auth/challenge',
      'google-drive/auth'
    ]);
    expect(await consentRequests(page)).toBe(1);
    expect(broadcast.calls).toHaveLength(0);

    await page.getByTestId('sign-in-again-toast-action').click();
    await expect(new LoginForm(page).usernameInput).toHaveValue(VOTER);
  });

  test('GDRIVE-SESSION-03 — consent with a Google account without the wallet asks to sign in again', async ({ page }) => {
    const requests = await stubGoogle(page, [FORBIDDEN, OK]);
    const broadcast = await installBroadcastInterceptor(page);
    await gotoTrendingLoggedIn(page);

    await new HomePage(page).getFirstPostUpvoteButton.click();

    await expect(page.getByTestId('google-drive-session-ended-message')).toBeVisible({ timeout: SIGN_TIMEOUT_MS });
    await expect(page.getByRole('dialog', { name: EN.google_drive_error.wallet_not_found_title })).toHaveCount(0);
    expect(requests.paths).not.toContainEqual(expect.stringMatching(/\/api\/auth\/login$/));
    expect(await consentRequests(page)).toBe(1);
    expect(broadcast.calls).toHaveLength(0);
  });

  test('GDRIVE-SESSION-02 — both routes still refuse a request from another site', async ({ context }) => {
    for (const path of ['/api/google-drive/refresh', '/api/google-drive/auth']) {
      const response = await context.request.post(path, {
        headers: { 'x-csrf-token': '1', origin: 'https://attacker.example', 'sec-fetch-site': 'cross-site' },
        data: { refreshToken: 'refresh-token', code: 'authorization-code' }
      });
      expect(response.status(), path).toBe(FORBIDDEN);
    }
  });
});
