import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { installBroadcastInterceptor } from '../support/broadcastInterceptor';
import { LoginForm } from '../support/pages/loginForm';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub } from '../support/walletApiStub';
import { recordAvatarNames, recordedAvatarNames } from '../support/avatarNames';
import enWallet from '../../../locales/en/common_wallet.json';

/**
 * The wallet header tells how powerful the login is: a key badge on the avatar while a safe-storage
 * or WIF session holds the active key, the key (or, for a signer that picks the key per operation,
 * the signer's name) in the account menu and in the avatar button's accessible name. The action for
 * the key the session lacks is on Keys & Permissions, not in the menu: a safe-storage session adds it
 * in How you sign, next to the keys it holds, and its "This device" section offers none; a WIF session
 * gives the active key up from "This device" by signing the same account in with its posting key; a
 * signer has no section. A posting session opens the
 * wallet too, without the badge, and is asked for the active key only when an operation needs it
 * (postingSessionActiveKey.spec.ts). The seeded safe-storage sessions have no keys in safe storage,
 * so they hold only the key they signed in with. Until the page has read the keys a session holds,
 * the avatar names no key: a safe-storage session's are read once the account menu opens or the page
 * starts safe storage (DR-005), so these specs open the menu before naming the key. Reads come from
 * the stub node (support/walletApiStub.ts).
 */

const HYDRATION_TIMEOUT = 30_000;
const EN_MENU = enWallet.navigation.user_menu;
const VIEWPORTS = [
  { width: 375, height: 800 },
  { width: 1280, height: 800 }
];
/** Randomly generated, of no account. */
const POSTING_WIF = '5JSTSDF5nUcChE6SeyWG28ktUevv1Bg6rUnmueRQw2cxyGqE4oT';

let stub: Server;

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

const ownTransfersPage = `${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`;
const ownPermissionsPage = `${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/permissions`;

const storedUser = (page: Page) =>
  page.evaluate((): unknown => JSON.parse(window.localStorage.getItem('user') ?? 'null'));

async function openAccountMenu(page: Page) {
  const menu = page.getByRole('menu');
  await expect(async () => {
    await page.getByTestId('profile-avatar-button').click();
    await expect(menu).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
  return menu;
}

/** Opens the account menu, which reads the keys safe storage holds, and closes it again */
async function readKeysThroughMenu(page: Page) {
  const menu = await openAccountMenu(page);
  await expect(menu.getByTestId('login-authority-chip')).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

/** Opens the account's Keys & Permissions page; resolves with its "This device" section */
async function openThisDevice(page: Page) {
  await page.goto(ownPermissionsPage);
  await expect(page.getByTestId('how-you-sign')).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  return page.getByTestId('this-device-section');
}

/** Expects How you sign to offer adding just the `label` key, and "This device" to offer no key action */
async function expectOneAddKeyControl(page: Page, label: string) {
  const section = await openThisDevice(page);
  await expect(page.getByTestId('how-you-sign').getByTestId('add-safe-storage-key')).toHaveText([label], {
    timeout: HYDRATION_TIMEOUT
  });
  await expect(section).toBeVisible();
  await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(1);
  await expect(section.getByTestId('login-key-action')).toHaveCount(0);
}

/** A name that starts with `name`: once the page has started safe storage, the avatar also tells a lock */
const namePrefix = (name: string) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

test.describe('A safe storage session with the active key', () => {
  test.beforeEach(async ({ page }) => {
    await logInAsStubAccount(page, { loginType: 'hbauth', keyType: 'active' });
  });

  test('WALLET-LOGIN-KEY-01 — the avatar carries the key badge and names the active key, and How you sign alone adds the posting key', async ({
    page
  }) => {
    await recordAvatarNames(page);
    await page.goto(ownTransfersPage);
    const avatar = page.getByTestId('profile-avatar-button');
    const badge = avatar.getByTestId('login-key-badge');

    await readKeysThroughMenu(page);
    await expect(avatar).toHaveAccessibleName(namePrefix(`${STUB_ACCOUNT} account menu, active key`));
    // Before the keys are read, only the account: never the posting key the session does not hold
    const names = await recordedAvatarNames(page);
    expect(names[0]).toBe(`${STUB_ACCOUNT} account menu`);
    expect(names.filter((name) => name.includes('posting'))).toEqual([]);
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('title', EN_MENU.active_key_badge);

    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId('login-authority-chip')).toHaveText(EN_MENU.key_type.active);
    await expect(menu.getByTestId('login-key-action')).toHaveCount(0);

    await expectOneAddKeyControl(page, EN_MENU.add_posting_key);
  });

  test('WALLET-LOGIN-KEY-02 — the badge does not move the avatar at mobile or desktop width', async ({ page }) => {
    await page.goto(ownTransfersPage);
    const avatar = page.getByTestId('profile-avatar-button');
    const badge = avatar.getByTestId('login-key-badge');

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      await expect(badge).toBeVisible({ timeout: HYDRATION_TIMEOUT });
      await expect(badge).toHaveCSS('position', 'absolute');
      const withBadge = await avatar.boundingBox();
      await badge.evaluate((element) => {
        element.style.display = 'none';
      });
      expect(await avatar.boundingBox(), `${viewport.width}px`).toEqual(withBadge);
      await badge.evaluate((element) => {
        element.style.display = '';
      });
    }
  });
});

test.describe('A WIF session with the active key', () => {
  test('WALLET-LOGIN-KEY-05 — Keys & Permissions switches to the posting key', async ({ page }) => {
    await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, { loginType: 'wif', keyType: 'active' });
    const section = await openThisDevice(page);
    const avatar = page.getByTestId('profile-avatar-button');
    await expect(avatar.getByTestId('login-key-badge')).toBeVisible({ timeout: HYDRATION_TIMEOUT });

    const action = section.getByTestId('login-key-action');
    await expect(action).toHaveText(EN_MENU.switch_to_posting_key);
    await action.click();

    const loginForm = new LoginForm(page);
    await expect(loginForm.loginDialog).toBeVisible();
    await expect(loginForm.usernameInput).toHaveValue(STUB_ACCOUNT);
    await expect(loginForm.wifInput).toHaveAttribute('placeholder', 'WIF posting private key');

    await loginForm.otherSignInOptionsButton.click();
    await expect(loginForm.otherSignInOptionsUsernameInput).toHaveValue(STUB_ACCOUNT);
    await loginForm.signInWithWifButton.click();
    await expect(loginForm.headerEnterYourKey).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await loginForm.postingPrivateKeyInput.fill(POSTING_WIF);
    await loginForm.postingPrivateKeySubmitButton.click();

    await expect(avatar).toHaveAccessibleName(`${STUB_ACCOUNT} account menu, posting key`, {
      timeout: HYDRATION_TIMEOUT
    });
    await expect(avatar.getByTestId('login-key-badge')).toHaveCount(0);
    expect(await storedUser(page)).toMatchObject({ isLoggedIn: true, username: STUB_ACCOUNT, keyType: 'posting' });
  });
});

test.describe('A safe storage session with the posting key', () => {
  test('WALLET-LOGIN-KEY-03 — the avatar names the posting key without a badge, and How you sign alone adds the active key', async ({
    page
  }) => {
    await logInAsStubAccount(page, { loginType: 'hbauth', keyType: 'posting' });
    await page.goto(ownTransfersPage);
    const avatar = page.getByTestId('profile-avatar-button');

    await readKeysThroughMenu(page);
    await expect(avatar).toHaveAccessibleName(namePrefix(`${STUB_ACCOUNT} account menu, posting key`));
    await expect(avatar.getByTestId('login-key-badge')).toHaveCount(0);

    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId('login-authority-chip')).toHaveText(EN_MENU.key_type.posting);

    await expectOneAddKeyControl(page, EN_MENU.add_active_key);
  });
});

test.describe('A Keychain session', () => {
  test('WALLET-LOGIN-KEY-04 — the signer is named, with no badge, no key action and no This device section', async ({ page }) => {
    await logInAsStubAccount(page, { loginType: 'keychain', keyType: 'active' });
    await page.goto(ownTransfersPage);
    const avatar = page.getByTestId('profile-avatar-button');

    await expect(avatar).toHaveAccessibleName(`${STUB_ACCOUNT} account menu, ${EN_MENU.login_method.keychain}`, {
      timeout: HYDRATION_TIMEOUT
    });
    await expect(avatar.getByTestId('login-key-badge')).toHaveCount(0);

    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId('login-authority-chip')).toHaveText(EN_MENU.login_method.keychain);
    await expect(menu.getByTestId('login-key-action')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await openThisDevice(page);
    await expect(page.getByTestId('this-device-section')).toHaveCount(0);
  });

  test('WALLET-LOGIN-KEY-06 — signed in with the posting key, it is still named as Keychain: Keychain holds the active key', async ({
    page
  }) => {
    await logInAsStubAccount(page, { loginType: 'keychain', keyType: 'posting' });
    await page.goto(ownTransfersPage);

    await expect(page.getByTestId('profile-avatar-button')).toHaveAccessibleName(
      `${STUB_ACCOUNT} account menu, ${EN_MENU.login_method.keychain}`,
      { timeout: HYDRATION_TIMEOUT }
    );
  });
});
