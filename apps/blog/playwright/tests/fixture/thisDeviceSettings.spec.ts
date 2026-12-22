import type { Page } from '@playwright/test';
import { KeyType, LoginType } from '@smart-signer/types/common';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { LoginForm } from '../support/pages/loginForm';
import { SettingsPage } from '../support/pages/settingsPage';
import { gotoLoggedIn } from '../support/postDisplayContext';
import { SETTINGS_USER } from '../support/userSettingsContext';
import { TIMEOUTS } from '../support/constants';
import enBlog from '../../../locales/en/common_blog.json';
import plBlog from '../../../locales/pl/common_blog.json';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';
import plSmartSigner from '../../../../../packages/smart-signer/locales/pl/smart-signer.json';

/**
 * The "This device" section of the signed-in account's settings page holds what the account menu
 * held before: the action for the key the session lacks (a safe-storage session adds it next to its
 * key, a WIF or passkey session moves to it through the login dialog for the same account), the lock
 * state of a safe-storage session and turning its biometric unlock on (Chromium has WebAuthn). A
 * signer that picks the key per operation has none of them, and no section. The seeded safe-storage
 * sessions have no keys in safe storage and are locked, so they hold only the key they signed in
 * with and do not show the question before active-key operations, which is read from an unlocked
 * wallet only (safeStoragePasskeyUnlock.spec.ts and the wallet's activeCheck.spec.ts cover it).
 *
 * Fixtures: reuses `loggedInUserSettings` (read-only on replay), whose user the seeded one is.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- thisDeviceSettings
 */

test.skip(isRecordMode, 'replay-only: shares the loggedInUserSettings recording');
test.use({ fixtureTestName: 'loggedInUserSettings' });

const EN_MENU = enBlog.navigation.user_menu;

async function openThisDevice(page: Page) {
  await gotoLoggedIn(page, `/@${SETTINGS_USER}/settings`);
  await new SettingsPage(page).waitForReady();
  return page.getByTestId('this-device-section');
}

async function expectKeyLoginDialog(page: Page, keyType: KeyType) {
  const loginForm = new LoginForm(page);
  await expect(loginForm.loginDialog).toBeVisible();
  await expect(loginForm.usernameInput).toHaveValue(SETTINGS_USER);
  await expect(loginForm.wifInput).toHaveAttribute('placeholder', `WIF ${keyType} private key`);
}

test.describe('Safe storage session with the active key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.hbauth, keyType: KeyType.active } });

  test('THIS-DEVICE-01 — the section tells the keys locked with the idle time and adds the posting key', async ({ page }) => {
    const section = await openThisDevice(page);

    await expect(section.getByRole('heading')).toHaveText(enSmartSigner.this_device.title);
    await expect(section.getByTestId('safe-storage-locked-note')).toHaveText(enSmartSigner.session_time.locked_note, {
      timeout: TIMEOUTS.HYDRATION
    });
    await expect(section.getByTestId('session-time-note')).toContainText('Locks after 15 min idle');
    await expect(section.getByTestId('login-key-action')).toHaveText(EN_MENU.add_posting_key, { timeout: TIMEOUTS.HYDRATION });
    await expect(section.getByTestId('passkey-unlock-turn-on')).toHaveText(enSmartSigner.passkey_unlock.turn_on_label);
    await expect(section.getByTestId('active-check-setting')).toHaveCount(0);
  });

  test('THIS-DEVICE-02 — the section is translated', async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'pl', url: baseURL ?? '' }]);
    const section = await openThisDevice(page);

    await expect(section.getByRole('heading')).toHaveText(plSmartSigner.this_device.title);
    await expect(section.getByTestId('login-key-action')).toHaveText(plBlog.navigation.user_menu.add_posting_key, {
      timeout: TIMEOUTS.HYDRATION
    });
  });
});

test.describe('Safe storage session with the posting key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.hbauth, keyType: KeyType.posting } });

  test('THIS-DEVICE-03 — the section adds the active key', async ({ page }) => {
    const section = await openThisDevice(page);

    await expect(section.getByTestId('login-key-action')).toHaveText(EN_MENU.add_active_key, { timeout: TIMEOUTS.HYDRATION });
  });
});

test.describe('WIF session with the active key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.wif, keyType: KeyType.active } });

  test('THIS-DEVICE-04 — the section switches to the posting key, with no lock state or biometric unlock', async ({ page }) => {
    const section = await openThisDevice(page);

    const action = section.getByTestId('login-key-action');
    await expect(action).toHaveText(EN_MENU.switch_to_posting_key, { timeout: TIMEOUTS.HYDRATION });
    await expect(section.getByTestId('session-time-note')).toHaveCount(0);
    await expect(section.getByTestId('safe-storage-session-note-pending')).toHaveCount(0);
    await expect(section.getByTestId(/^passkey-unlock-turn-(on|off)$/)).toHaveCount(0);
    await action.click();
    await expectKeyLoginDialog(page, KeyType.posting);
  });
});

test.describe('WIF session with the posting key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.wif, keyType: KeyType.posting } });

  test('THIS-DEVICE-05 — the section leads to an active-key login of the account', async ({ page }) => {
    const section = await openThisDevice(page);

    const action = section.getByTestId('login-key-action');
    await expect(action).toHaveText(EN_MENU.log_in_with_active_key, { timeout: TIMEOUTS.HYDRATION });
    await action.click();
    await expectKeyLoginDialog(page, KeyType.active);
  });
});

test.describe('Keychain session', () => {
  test.use({ authenticatedUser: { loginType: LoginType.keychain, keyType: KeyType.active } });

  test('THIS-DEVICE-06 — a signer has no section', async ({ page }) => {
    await openThisDevice(page);

    await expect(page.getByTestId('this-device-section')).toHaveCount(0);
  });
});
