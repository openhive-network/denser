import type { BrowserContext, Page } from '@playwright/test';
import { sealData, unsealData } from 'iron-session';
import { test, expect } from '../support/fixture-proxy-test';
import {
  FIXTURE_COOKIE_NAME,
  FIXTURE_COOKIE_PASSWORD,
  FIXTURE_POSTING_WIF
} from '../support/fixture-auth/constants';
import { installImageUploadStub, TINY_PNG } from '../support/fixture-auth/image-upload-stub';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { ProfileUserMenu } from '../support/pages/profileUserMenu';
import { POST_AUTHOR, gotoSubmitLoggedIn } from '../support/postCreationContext';
import { toastRegion } from '../support/toasts';
import enSmartSigner from '@smart-signer/locales/en/smart-signer.json';
import { LoginType, type IronSessionData } from '@smart-signer/types/common';
import { googleDriveTokensAfterExchange } from '@smart-signer/lib/google-drive-token-request';

/**
 * Signed in with Google Drive with the posting key: the first image upload reads the posting key
 * from the Drive wallet, asking for its password, and keeps it in the tab; the next upload signs
 * with it without asking, until the key sits unused for the idle time. The refresh route serves
 * only a refresh token the session's own code exchange got, and signing out drops the stored
 * refresh token without asking Google to revoke it. Each wallet read gets its own access token, a
 * sign-out during a refresh leaves no refresh token, and a key the wallet lacks is told in a dialog.
 * A Google window the user closed ends the upload quietly, one the browser blocked with a message,
 * and the next upload asks Google again.
 *
 * Google is stubbed: Identity Services hands the code to the signer, the code exchange is answered
 * by the test, and the Drive API serves a wallet file encrypted here with the wallet password, as
 * Hive Bridge writes it. The refresh route is the app's own, but where a test answers it.
 *
 * Fixtures: reuses `postCreateImage` (read-only on replay), as postCreateImageKeyPrompt.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- postCreateImageGoogleDrive
 */

test.use({
  fixtureTestName: 'postCreateImage',
  authenticatedUser: { loginType: LoginType.google, authenticateOnBackend: true },
  bypassCSP: true
});

const GOOGLE_CLIENT_ID = 'fixture-client.apps.googleusercontent.com';
const WALLET_FILE_NAME = 'hivebridge_wallet.json';
const WALLET_FILE_ID = 'wallet-file-id';
const WALLET_PASSWORD = 'drive-wallet-password';
const REFRESH_TOKEN = 'refresh-token-from-the-stubbed-exchange';
// The upload loads the signing stack (wax, Beekeeper) first
const SIGN_TIMEOUT_MS = 30_000;
const FORBIDDEN = 403;
const REFRESH_TOKEN_KEY = `google_refresh_token.${POST_AUTHOR}`;
/** The shortest idle time the user may choose, chosen here so the test does not depend on the deployment's */
const IDLE_SECONDS = 5 * 60;
const SESSION_TIME_CHOICE_KEY = 'safe-storage-session-time';
/** Left in the text in place of an image that was not uploaded */
const FAILED_UPLOAD_TEXT = 'UPLOAD FAILED';
const CONSENT_REQUESTS_GLOBAL = '__googleConsentRequests';

/** The wallet file Hive Bridge saves, holding a `role` key: the data encrypted with the key wax derives from the password */
async function encryptedWalletFile(role: string): Promise<string> {
  // ES modules only, which Playwright's CommonJS spec loading cannot require
  const { createWaxFoundation } = await import('@hiveio/wax');
  const { withEphemeralWallet } = await import('@smart-signer/lib/ephemeral-beekeeper');
  const wax = await createWaxFoundation();
  const { wifPrivateKey } = wax.getPrivateKeyFromPassword('dummyaccount', 'posting', WALLET_PASSWORD);
  const walletData = {
    version: '3.0.0',
    hive: { accounts: { [POST_AUTHOR]: { roleDefinitions: { [role]: { privateKey: FIXTURE_POSTING_WIF } } } } }
  };
  return withEphemeralWallet('drive-wallet-file', async (wallet) => {
    const publicKey = await wallet.importKey(wifPrivateKey);
    return wallet.encryptData(JSON.stringify(walletData), publicKey);
  });
}

interface GoogleTraffic {
  /** Wallet file downloads from the Drive API */
  fileReads: () => number;
  /** Authorization codes exchanged, each after a consent given to Google */
  exchanges: () => number;
  /** Requests to any Google host asking to revoke a token */
  revocations: string[];
}

async function stubGoogle(page: Page, walletRole = 'posting'): Promise<GoogleTraffic> {
  const walletFile = await encryptedWalletFile(walletRole);
  let fileReads = 0;
  let exchanges = 0;
  const revocations: string[] = [];
  page.on('request', (request) => {
    if (/revoke/i.test(request.url())) revocations.push(request.url());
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
  await page.route('**/api/google-drive/auth', (route) => {
    exchanges += 1;
    return route.fulfill({ json: { accessToken: 'access-token', refreshToken: REFRESH_TOKEN } });
  });
  await page.route('https://www.googleapis.com/drive/v3/files**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith(`/files/${WALLET_FILE_ID}`)) {
      fileReads += 1;
      return route.fulfill({ contentType: 'text/plain', body: walletFile });
    }
    return route.fulfill({ json: { files: [{ id: WALLET_FILE_ID, name: WALLET_FILE_NAME }] } });
  });
  await page.addInitScript(() => {
    Reflect.set(window, 'google', {
      accounts: {
        oauth2: {
          initCodeClient: (config: { callback: (response: { code: string }) => void }) => ({
            requestCode: () => config.callback({ code: 'authorization-code' })
          })
        }
      }
    });
  });
  await page.addInitScript(
    ({ key, seconds }) => {
      const now = Date.now();
      window.localStorage.setItem(key, JSON.stringify({ value: seconds, expiresAt: null, createdAt: now }));
    },
    { key: SESSION_TIME_CHOICE_KEY, seconds: IDLE_SECONDS }
  );
  return { fileReads: () => fileReads, exchanges: () => exchanges, revocations };
}

/** After `stubGoogle`: the first request for consent ends with Google's `error_callback` of `type`, the later ones with a code */
async function failFirstConsent(page: Page, type: 'popup_closed' | 'popup_failed_to_open'): Promise<void> {
  await page.addInitScript(
    ({ requestsGlobal, failureType }) => {
      Reflect.set(window, requestsGlobal, 0);
      Reflect.set(window, 'google', {
        accounts: {
          oauth2: {
            initCodeClient: (config: {
              callback: (response: { code: string }) => void;
              error_callback?: (error: { type: string }) => void;
            }) => ({
              requestCode: () => {
                const requests = Reflect.get(window, requestsGlobal) + 1;
                Reflect.set(window, requestsGlobal, requests);
                if (requests === 1) config.error_callback?.({ type: failureType });
                else config.callback({ code: 'authorization-code' });
              }
            })
          }
        }
      });
    },
    { requestsGlobal: CONSENT_REQUESTS_GLOBAL, failureType: type }
  );
}

const consentRequests = (page: Page): Promise<number> =>
  page.evaluate((requestsGlobal) => Reflect.get(window, requestsGlobal), CONSENT_REQUESTS_GLOBAL);

async function uploadImage(editor: PostEditorPage): Promise<void> {
  await editor.getImageFileInput.setInputFiles({ name: 'tiny.png', mimeType: 'image/png', buffer: TINY_PNG });
}

/** Types the wallet password into the open prompt */
async function answerPasswordPrompt(loginForm: LoginForm): Promise<void> {
  await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: SIGN_TIMEOUT_MS });
  await loginForm.passwordToUnlockKeyInput.fill(WALLET_PASSWORD);
  await loginForm.passwordToUnlockKeySubmitButton.click();
  await expect(loginForm.enterYourPasswordForm).toHaveCount(0, { timeout: SIGN_TIMEOUT_MS });
}

const storedRefreshToken = (page: Page): Promise<string | null> =>
  page.evaluate((key) => window.localStorage.getItem(key), REFRESH_TOKEN_KEY);

/** Adds to the server session the record of a code exchange that got `refreshToken` for the signed-in user */
async function recordOwnRefreshToken(context: BrowserContext, refreshToken: string): Promise<void> {
  const cookie = (await context.cookies()).find(({ name }) => name === FIXTURE_COOKIE_NAME);
  if (!cookie) throw new Error('The signed-in session has no cookie');
  const session = await unsealData<IronSessionData>(cookie.value, { password: FIXTURE_COOKIE_PASSWORD });
  const googleDriveTokens = googleDriveTokensAfterExchange(session.googleDriveTokens, { username: POST_AUTHOR }, refreshToken);
  await context.addCookies([
    { ...cookie, value: await sealData({ ...session, googleDriveTokens }, { password: FIXTURE_COOKIE_PASSWORD }) }
  ]);
}

const refreshStatus = async (context: BrowserContext, refreshToken: string): Promise<number> =>
  (
    await context.request.post('/api/google-drive/refresh', {
      headers: { 'x-csrf-token': '1', 'sec-fetch-site': 'same-origin' },
      data: { refreshToken }
    })
  ).status();

test.describe('Google Drive sign-in — the kept key and the refresh token', () => {
  test('GDRIVE-KEY-01 — the posting key read once signs the next upload, until it sits idle', async ({ page }) => {
    const google = await stubGoogle(page);
    const uploads = await installImageUploadStub(page);
    await page.clock.install();
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();
    const loginForm = new LoginForm(page);

    await uploadImage(editor);
    await answerPasswordPrompt(loginForm);
    await expect.poll(() => uploads.count(), { timeout: SIGN_TIMEOUT_MS }).toBe(1);
    const readsForFirstUpload = google.fileReads();

    await uploadImage(editor);
    await expect.poll(() => uploads.count(), { timeout: SIGN_TIMEOUT_MS }).toBe(2);
    await expect(loginForm.enterYourPasswordForm).toHaveCount(0);
    expect(google.fileReads(), 'the kept key signs without reading the wallet again').toBe(readsForFirstUpload);

    await page.clock.fastForward(IDLE_SECONDS * 1000);
    await uploadImage(editor);
    await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: SIGN_TIMEOUT_MS });
    expect(uploads.count(), 'nothing is signed before the password is typed again').toBe(2);
    await answerPasswordPrompt(loginForm);
    await expect.poll(() => uploads.count(), { timeout: SIGN_TIMEOUT_MS }).toBe(3);
  });

  test('GDRIVE-KEY-02 — the refresh route serves only the session’s own token, and sign-out revokes nothing', async ({
    page,
    context
  }) => {
    const google = await stubGoogle(page);
    await installImageUploadStub(page);
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();

    await uploadImage(editor);
    await answerPasswordPrompt(new LoginForm(page));
    await expect
      .poll(() => storedRefreshToken(page), { timeout: SIGN_TIMEOUT_MS })
      .toBe(REFRESH_TOKEN);

    // The test answered that code exchange, so the session never got this token
    expect(await refreshStatus(context, REFRESH_TOKEN)).toBe(FORBIDDEN);
    expect(await refreshStatus(context, 'a-token-copied-from-another-browser')).toBe(FORBIDDEN);
    await recordOwnRefreshToken(context, 'own-refresh-token');
    // Passed on to Google, which this build has no client for: refused only before it
    expect(await refreshStatus(context, 'own-refresh-token')).not.toBe(FORBIDDEN);

    await page.reload();
    await new HomePage(page).profileAvatarButton.click();
    const loggedOut = page.waitForResponse('**/api/auth/logout');
    await new ProfileUserMenu(page).logoutLink.click();
    expect((await loggedOut).ok()).toBe(true);
    await expect.poll(() => storedRefreshToken(page)).toBeNull();
    expect(google.revocations).toEqual([]);
  });

  test('GDRIVE-KEY-03 — a second wallet read gets a new access token without a new consent', async ({ page }) => {
    const google = await stubGoogle(page);
    let refreshes = 0;
    await page.route('**/api/google-drive/refresh', (route) => {
      refreshes += 1;
      return route.fulfill({ json: { accessToken: 'refreshed-access-token' } });
    });
    const uploads = await installImageUploadStub(page);
    await page.clock.install();
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();
    const loginForm = new LoginForm(page);

    await uploadImage(editor);
    await answerPasswordPrompt(loginForm);
    await expect.poll(() => uploads.count(), { timeout: SIGN_TIMEOUT_MS }).toBe(1);
    expect(google.exchanges(), 'no refresh token yet: Google asks for consent').toBe(1);
    expect(refreshes).toBe(0);

    await page.clock.fastForward(IDLE_SECONDS * 1000);
    await uploadImage(editor);
    await answerPasswordPrompt(loginForm);
    await expect.poll(() => uploads.count(), { timeout: SIGN_TIMEOUT_MS }).toBe(2);
    expect(refreshes, 'the first read kept no access token').toBe(1);
    expect(google.exchanges()).toBe(1);
  });

  test('GDRIVE-KEY-04 — a sign-out while the access token is refreshed leaves no refresh token', async ({ page }) => {
    await stubGoogle(page);
    let answerRefresh = () => {};
    const refreshHeld = new Promise<void>((resolve) => {
      answerRefresh = resolve;
    });
    await page.route('**/api/google-drive/refresh', async (route) => {
      await refreshHeld;
      await route.fulfill({ json: { accessToken: 'refreshed-access-token' } });
    });
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();
    await page.evaluate(([key, token]) => window.localStorage.setItem(key, token), [REFRESH_TOKEN_KEY, REFRESH_TOKEN]);

    const refreshRequested = page.waitForRequest('**/api/google-drive/refresh', { timeout: SIGN_TIMEOUT_MS });
    await uploadImage(editor);
    await refreshRequested;
    await new HomePage(page).profileAvatarButton.click();
    await new ProfileUserMenu(page).logoutLink.click();
    await expect.poll(() => storedRefreshToken(page)).toBeNull();

    // The signer goes on to Drive only once it is done with the refresh's answer
    const driveRequested = page.waitForRequest('https://www.googleapis.com/drive/v3/files**');
    answerRefresh();
    await driveRequested;
    expect(await storedRefreshToken(page)).toBeNull();
  });

  test('GDRIVE-KEY-05 — a wallet without the posting key shows the missing-key dialog and signs nothing', async ({ page }) => {
    await stubGoogle(page, 'active');
    const uploads = await installImageUploadStub(page);
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();

    await uploadImage(editor);
    await answerPasswordPrompt(new LoginForm(page));
    await expect(page.getByRole('dialog', { name: enSmartSigner.google_drive_error.key_not_found_title })).toBeVisible({
      timeout: SIGN_TIMEOUT_MS
    });
    expect(uploads.count()).toBe(0);
  });

  test('GDRIVE-KEY-06 — closing the Google window ends the upload quietly, and the next one asks Google again', async ({
    page
  }) => {
    await stubGoogle(page);
    await failFirstConsent(page, 'popup_closed');
    const uploads = await installImageUploadStub(page);
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();
    const loginForm = new LoginForm(page);

    await uploadImage(editor);
    await expect(editor.getEditorContent).toContainText(FAILED_UPLOAD_TEXT, { timeout: SIGN_TIMEOUT_MS });
    await expect(toastRegion(page).getByRole('listitem')).toHaveCount(0);
    await expect(loginForm.enterYourPasswordForm).toHaveCount(0);
    expect(await consentRequests(page)).toBe(1);

    await uploadImage(editor);
    await answerPasswordPrompt(loginForm);
    await expect.poll(() => uploads.count(), { timeout: SIGN_TIMEOUT_MS }).toBe(1);
    expect(await consentRequests(page)).toBe(2);
  });

  test('GDRIVE-KEY-07 — a blocked Google window says so once, and the next upload asks Google again', async ({ page }) => {
    await stubGoogle(page);
    await failFirstConsent(page, 'popup_failed_to_open');
    const uploads = await installImageUploadStub(page);
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();

    await uploadImage(editor);
    await expect(page.getByTestId('auth-failure-message')).toHaveText(enSmartSigner.google_drive_error.popup_blocked, {
      timeout: SIGN_TIMEOUT_MS
    });
    expect(await consentRequests(page)).toBe(1);

    await uploadImage(editor);
    await answerPasswordPrompt(new LoginForm(page));
    await expect.poll(() => uploads.count(), { timeout: SIGN_TIMEOUT_MS }).toBe(1);
    expect(await consentRequests(page)).toBe(2);
  });
});
