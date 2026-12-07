import type { Locator } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import {
  answerKeyReferences,
  giveKeyRole,
  openAddAccountDialog,
  openAddNewKey,
  PAGE_WITH_HEADER,
  SIGN_IN_TIMEOUT_MS,
  storeAccount
} from '../support/safeStorageContext';

/**
 * The icon buttons of the safe-storage sign-in and "Add new key" forms as a screen reader meets
 * them: the account-list chevron is named, and each eye button beside a secret field is named for
 * what it does and tells by aria-pressed whether the field shows its value.
 *
 * Fixtures: reuses `accountSwitchLogout` (read-only on replay), as safeStorageKeyboardChecks.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- safeStorageAccessibleNames
 */

test.skip(isRecordMode, 'replay-only: shares the accountSwitchLogout recording');
test.use({ fixtureTestName: 'accountSwitchLogout', authenticatedUser: { authenticateOnBackend: true } });

/** Presses the eye button named `name` twice: the field it belongs to shows its value, then hides it */
async function expectShowToggle(form: Locator, name: string, field: Locator) {
  const toggle = form.getByRole('button', { name, exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(field).toHaveAttribute('type', 'password');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(field).toHaveAttribute('type', 'text');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(field).toHaveAttribute('type', 'password');
}

test.describe('Safe-storage icon buttons', () => {
  test('BLOG-SAFE-STORAGE-NAMES-01 — the sign-in form names its eye buttons and tells whether each is pressed', async ({
    page
  }) => {
    await page.goto(PAGE_WITH_HEADER);

    const loginForm = await openAddAccountDialog(page);
    await expect(loginForm.wifInput).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await expectShowToggle(loginForm.loginDialog, 'Show password', loginForm.passwordInput);
    await expectShowToggle(loginForm.loginDialog, 'Show key', loginForm.wifInput);
  });

  test('BLOG-SAFE-STORAGE-NAMES-02 — the account-list chevron is a menu button named for what it opens', async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    await answerKeyReferences(page);
    await giveKeyRole(page, () => 'posting');
    await page.goto(PAGE_WITH_HEADER);
    await storeAccount(page);

    const loginForm = await openAddAccountDialog(page);
    const chooseAccount = loginForm.loginDialog.getByRole('button', { name: 'Choose account', exact: true });
    await expect(chooseAccount).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await expect(chooseAccount).toHaveAttribute('aria-haspopup', 'menu');
  });

  test('BLOG-SAFE-STORAGE-NAMES-03 — "Add new key" names its eye button and tells whether it is pressed', async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    await answerKeyReferences(page);
    await giveKeyRole(page, () => 'posting');
    await page.goto(PAGE_WITH_HEADER);
    await storeAccount(page);

    const updateKeyForm = await openAddNewKey(page);
    await expectShowToggle(updateKeyForm, 'Show password', updateKeyForm.getByTestId('login-form-password'));
  });
});
