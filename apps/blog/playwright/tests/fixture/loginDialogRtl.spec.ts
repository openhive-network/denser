import type { Page } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { TIMEOUTS } from '../support/constants';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { expectHeadingClear, expectIconGap } from '../support/loginDialogLayout';
import { clickUntilOpen } from '../support/uiPrimitives';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * The sign-in dialog laid out right to left (ar): in every view the close button stays clear of the
 * step's heading, and the key icons of "Other sign-in options" and of the methods list keep a gap
 * to their text on the side the text starts from. en and pl keep that gap on the left-to-right side.
 * The views of an account held in safe storage: loginDialogRtlStoredAccount.spec.ts.
 *
 * Opens the dialog from the trending feed and reads no other chain data, so it reuses the trending
 * feed recording, as loginMethodInfo.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- loginDialogRtl
 */

test.skip(isRecordMode, 'replay-only: shares the homeMainPage recording');
test.use({ fixtureTestName: 'homeMainPage' });

const PHONE = { width: 390, height: 844 };
const VIEWPORTS = [{ width: 1280, height: 900 }, PHONE] as const;
// Below Tailwind's `sm` the header swaps its Login button for an icon button
const SM_BREAKPOINT_PX = 640;
const METHOD_BUTTONS = [
  'metamask-extension-button',
  'google-button',
  'hive-keychain-extension-button',
  'peakvault-extension-button',
  'sign-in-with-wif-button',
  'passkey-signer-button',
  'hive-auth-button'
] as const;

async function openLoginDialog(page: Page): Promise<LoginForm> {
  const loginForm = new LoginForm(page);
  const phone = (page.viewportSize()?.width ?? SM_BREAKPOINT_PX) < SM_BREAKPOINT_PX;
  const loginButton = phone ? page.getByTestId('login-btn-mobile') : new HomePage(page).loginBtn;
  await page.goto('/trending', { waitUntil: 'domcontentloaded' });
  await clickUntilOpen(loginButton, loginForm.usernameInput);
  await expect(loginForm.otherSignInOptionsButton).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  return loginForm;
}

async function openMethodsList(loginForm: LoginForm): Promise<void> {
  await clickUntilOpen(loginForm.otherSignInOptionsButton, loginForm.otherSignInOptionsDescription);
}

async function expectMethodIconGaps(loginForm: LoginForm, direction: 'rtl' | 'ltr'): Promise<void> {
  for (const testId of METHOD_BUTTONS) {
    await expectIconGap(loginForm.loginDialog.getByTestId(testId), direction, testId);
  }
}

for (const viewport of VIEWPORTS) {
  test(`LOGIN-RTL-01 [ar ${viewport.width}x${viewport.height}]: the close button clears the heading of every view and the key icons keep their gap`, async ({
    page,
    baseURL
  }) => {
    await page.setViewportSize(viewport);
    await setUiLocale(page.context(), 'ar', baseURL);
    const loginForm = await openLoginDialog(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    await expectHeadingClear(loginForm, 'safe storage');
    await expectIconGap(loginForm.otherSignInOptionsButton, 'rtl', 'other-sign-in-options-button');

    await openMethodsList(loginForm);
    await expectHeadingClear(loginForm, 'other sign-in options');
    await expectMethodIconGaps(loginForm, 'rtl');

    await loginForm.loginDialog.getByTestId('passkey-signer-button').click();
    await expect(loginForm.loginDialog.getByTestId('passkey-signin')).toBeVisible();
    await expectHeadingClear(loginForm, 'passkey');
  });
}

for (const locale of ['en', 'pl'] as const) {
  test(`LOGIN-RTL-02 [${locale} 390x844]: the key icons keep their gap on the left-to-right side`, async ({
    page,
    baseURL
  }) => {
    await page.setViewportSize(PHONE);
    await setUiLocale(page.context(), locale, baseURL);
    const loginForm = await openLoginDialog(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    await expectIconGap(loginForm.otherSignInOptionsButton, 'ltr', 'other-sign-in-options-button');
    await openMethodsList(loginForm);
    await expectMethodIconGaps(loginForm, 'ltr');
  });
}

const SAFE_STORAGE_INFO_CASES = [
  { locale: 'ar', viewport: PHONE },
  { locale: 'pl', viewport: PHONE },
  { locale: 'ar', viewport: { width: PHONE.height, height: PHONE.width } }
] as const;

for (const { locale, viewport } of SAFE_STORAGE_INFO_CASES) {
  test(`LOGIN-RTL-03 [${locale} ${viewport.width}x${viewport.height}]: the safe storage info tooltip stays inside the screen`, async ({
    page,
    baseURL
  }) => {
    await page.setViewportSize(viewport);
    await setUiLocale(page.context(), locale, baseURL);
    await openLoginDialog(page);

    // In ar the heading fits on one line, which leaves the icon with less room than the tooltip's width on either side
    await page.getByTestId('method-info-safe_storage').click();
    const tooltip = page.getByTestId('method-info-safe_storage-content');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toBeInViewport({ ratio: 1 });
    const box = await tooltip.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  });
}
