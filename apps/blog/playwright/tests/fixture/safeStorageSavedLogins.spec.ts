import { type Locator } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import { FIXTURE_POSTING_WIF } from '../support/fixture-auth/constants';
import {
  ACCOUNT,
  answerKeyReferences,
  giveKeyRole,
  openAddAccountDialog,
  PAGE_WITH_HEADER,
  SIGN_IN_TIMEOUT_MS,
  storeAccount
} from '../support/safeStorageContext';

/**
 * What the safe-storage sign-in tells a browser's password manager, which keeps one password for each
 * user name of a site. The account's key is saved under the account name, as Condenser's login form has
 * it; the safe storage password goes in a form of its own, under a name of its own, so that the browser
 * neither fills the key into its field nor offers to replace the key with it.
 *
 * Fixtures: reuses `accountSwitchLogout` (read-only on replay), whose add-account dialog it opens,
 * as safeStorageLoginKeyRole.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- safeStorageSavedLogins
 */

test.skip(isRecordMode, 'replay-only: shares the accountSwitchLogout recording');
test.use({ fixtureTestName: 'accountSwitchLogout', authenticatedUser: { authenticateOnBackend: true } });

const SAFE_STORAGE_LOGIN = `${ACCOUNT} (Safe Storage)`;
const STORAGE_PASSWORD = 'a storage password';
const PRIVATE_KEY_ERROR = 'This is a private key. Choose a different password.';

/** Fills the account and key fields as a browser fills in a login it has saved: both in one task */
async function fillSavedLogin(accountField: Locator, name: string, password: string) {
  await accountField.evaluate(
    (field, values) => {
      if (!(field instanceof HTMLInputElement)) throw new Error('not an input');
      const key = field.form?.querySelector<HTMLInputElement>('input[autocomplete="current-password"]');
      if (!key) throw new Error('no key field in the form of the account');
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      for (const [input, value] of [[field, values.name] as const, [key, values.password] as const]) {
        setValue?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    { name, password }
  );
}

test.describe('Safe-storage sign-in and the logins a browser saves', () => {
  test('BLOG-SAFE-STORAGE-SAVED-LOGIN-01 — the key and the password of a new wallet are a login each', async ({ page }) => {
    await page.goto(PAGE_WITH_HEADER);
    const loginForm = await openAddAccountDialog(page);
    await expect(loginForm.wifInput).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await loginForm.usernameInput.fill(ACCOUNT);

    const forms = loginForm.loginDialog.locator('form');
    await expect(forms).toHaveCount(2);
    const keyFields = forms.nth(0).locator('input[autocomplete]');
    await expect(keyFields).toHaveCount(2);
    await expect(keyFields.nth(0)).toHaveAttribute('autocomplete', 'username');
    await expect(keyFields.nth(0)).toHaveValue(ACCOUNT);
    await expect(keyFields.nth(1)).toHaveAttribute('autocomplete', 'current-password');

    const passwordFields = forms.nth(1).locator('input[autocomplete]');
    await expect(passwordFields).toHaveCount(2);
    await expect(passwordFields.nth(0)).toHaveAttribute('autocomplete', 'username');
    await expect(passwordFields.nth(0)).toHaveValue(SAFE_STORAGE_LOGIN);
    await expect(passwordFields.nth(1)).toHaveAttribute('autocomplete', 'new-password');
    await expect(loginForm.loginDialog.getByTestId('new-password-note')).toBeVisible();
  });

  test("BLOG-SAFE-STORAGE-SAVED-LOGIN-02 — another device's safe storage login filled in goes to the password field", async ({
    page
  }) => {
    await page.goto(PAGE_WITH_HEADER);
    const loginForm = await openAddAccountDialog(page);
    await expect(loginForm.wifInput).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await loginForm.usernameInput.focus();
    const filledForm = await loginForm.loginDialog.locator('form').first().elementHandle();
    await fillSavedLogin(loginForm.usernameInput, SAFE_STORAGE_LOGIN, STORAGE_PASSWORD);

    await expect(loginForm.passwordInput).toHaveValue(STORAGE_PASSWORD);
    await expect(loginForm.usernameInput).toHaveValue(ACCOUNT);
    await expect(loginForm.wifInput).toHaveValue('');
    await expect(loginForm.wifInput).toBeFocused();
    // Another form to the browser, which looks up the key of the account now in it
    expect(await filledForm?.evaluate((form) => form.isConnected)).toBe(false);

    await fillSavedLogin(loginForm.usernameInput, ACCOUNT, FIXTURE_POSTING_WIF);
    await expect(loginForm.wifInput).toHaveValue(FIXTURE_POSTING_WIF);
    await expect(loginForm.passwordInput).toHaveValue(STORAGE_PASSWORD);
  });

  test('BLOG-SAFE-STORAGE-SAVED-LOGIN-03 — a private key is not taken for a new password', async ({ page }) => {
    // The key is checked as its field loses focus: answered as the account's posting key
    await answerKeyReferences(page);
    await giveKeyRole(page, () => 'posting');
    await page.goto(PAGE_WITH_HEADER);
    const loginForm = await openAddAccountDialog(page);
    await expect(loginForm.wifInput).toBeVisible({ timeout: SIGN_IN_TIMEOUT_MS });
    await loginForm.usernameInput.fill(ACCOUNT);
    await loginForm.wifInput.fill(FIXTURE_POSTING_WIF);
    await loginForm.passwordInput.fill(FIXTURE_POSTING_WIF);

    await expect(loginForm.passwordErrorMessage).toHaveText(PRIVATE_KEY_ERROR);
    await expect(loginForm.saveSignInButton).toBeDisabled();
    await loginForm.passwordInput.fill(STORAGE_PASSWORD);
    await expect(loginForm.passwordErrorMessage).toHaveCount(0);
    await expect(loginForm.saveSignInButton).toBeEnabled();
  });

  test('BLOG-SAFE-STORAGE-SAVED-LOGIN-04 — a stored account signs in with the login of its password', async ({ page }) => {
    // Safe storage signs its registration with a key that is not the account's: verify_authority is stubbed
    await installBroadcastInterceptor(page);
    await answerKeyReferences(page);
    await giveKeyRole(page, () => 'posting');
    await page.goto(PAGE_WITH_HEADER);
    await storeAccount(page);

    const loginForm = await openAddAccountDialog(page);
    await expect(loginForm.usernameInput).toHaveValue(ACCOUNT, { timeout: SIGN_IN_TIMEOUT_MS });
    await expect(loginForm.usernameInput).toHaveAttribute('autocomplete', 'off');
    await expect(loginForm.loginDialog.getByTestId('saved-login-name')).toHaveValue(SAFE_STORAGE_LOGIN);
    await expect(loginForm.passwordInput).toHaveAttribute('autocomplete', 'current-password');
    await expect(loginForm.loginDialog.getByTestId('new-password-note')).toHaveCount(0);
  });
});
