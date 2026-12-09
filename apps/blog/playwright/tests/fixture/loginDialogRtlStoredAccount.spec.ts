import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import { expectHeadingClear } from '../support/loginDialogLayout';
import {
  ACCOUNT,
  answerKeyReferences,
  giveKeyRole,
  openAddAccountDialog,
  PAGE_WITH_HEADER,
  SIGN_IN_TIMEOUT_MS,
  storeAccount
} from '../support/safeStorageContext';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * The sign-in dialog laid out right to left (ar) for an account held in safe storage: the close
 * button stays clear of the heading of the stored account's view and of "Add new key". The other
 * views: loginDialogRtl.spec.ts.
 *
 * Fixtures: reuses `accountSwitchLogout` (read-only on replay), as safeStorageAccessibleNames.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- loginDialogRtlStoredAccount
 */

test.skip(isRecordMode, 'replay-only: shares the accountSwitchLogout recording');
test.use({ fixtureTestName: 'accountSwitchLogout', authenticatedUser: { authenticateOnBackend: true } });

test('LOGIN-RTL-03 [ar]: the close button clears the heading of the stored account and of "Add new key"', async ({
  page,
  baseURL
}) => {
  await installBroadcastInterceptor(page);
  await answerKeyReferences(page);
  await giveKeyRole(page, () => 'posting');
  await page.goto(PAGE_WITH_HEADER);
  await storeAccount(page);

  await setUiLocale(page.context(), 'ar', baseURL);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  const loginForm = await openAddAccountDialog(page);
  await expect(loginForm.usernameInput).toHaveValue(ACCOUNT, { timeout: SIGN_IN_TIMEOUT_MS });
  await expectHeadingClear(loginForm, 'stored account');

  await loginForm.loginDialog.getByTestId('safe-storage-key-update-link').click();
  await expect(loginForm.loginDialog.getByTestId('login-form-update-key')).toBeVisible();
  await expectHeadingClear(loginForm, 'add new key');
});
