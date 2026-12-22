import type { Page } from '@playwright/test';
import { KeyType, LoginType } from '@smart-signer/types/common';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { ProfileUserMenu } from '../support/pages/profileUserMenu';
import { gotoPostLoggedIn } from '../support/reblogShareContext';
import { DEFAULT_USER } from '../support/fixture-auth/seeder';
import { clickUntilOpen } from '../support/uiPrimitives';
import { recordAvatarNames, recordedAvatarNames } from '../support/avatarNames';
import enBlog from '../../../locales/en/common_blog.json';
import plBlog from '../../../locales/pl/common_blog.json';

/**
 * The header tells how powerful the login is: a key badge on the avatar while a safe-storage or WIF
 * session holds the active key, the key (or, for a signer that picks the key per operation, the
 * signer's name) in the account menu and in the avatar button's accessible name, and a menu item for
 * the key the session lacks: a safe-storage session adds it next to its key, a WIF session moves to
 * it by opening the login dialog for the same account. The seeded safe-storage sessions have no keys
 * in safe storage, so they hold only the key they signed in with. Until the page has read the keys a
 * session holds, the avatar names no key: a safe-storage session's are read once the account menu
 * opens or the page starts safe storage (DR-005), so these specs open the menu before naming the key.
 *
 * Fixtures: reuses `reblogShare` (read-only on replay); the header is the same on every page.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- loginKeyIndicator
 */

test.skip(isRecordMode, 'replay-only: shares the reblogShare recording');
test.use({ fixtureTestName: 'reblogShare' });

const USERNAME = DEFAULT_USER.username;
const EN_MENU = enBlog.navigation.user_menu;
const VIEWPORTS = [
  { width: 375, height: 800 },
  { width: 1280, height: 800 }
];

async function openAccountMenu(page: Page) {
  const menu = new ProfileUserMenu(page).profileMenuContent;
  await clickUntilOpen(new HomePage(page).profileAvatarButton, menu);
  return menu;
}

/** Opens the account menu, which reads the keys safe storage holds, and closes it again */
async function readKeysThroughMenu(page: Page) {
  const menu = await openAccountMenu(page);
  await expect(menu.getByTestId('login-authority-chip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

/** A name that starts with `name`: once the page has started safe storage, the avatar also tells a lock */
const namePrefix = (name: string) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

async function expectKeyLoginDialog(page: Page, keyType: KeyType) {
  const loginForm = new LoginForm(page);
  await expect(loginForm.loginDialog).toBeVisible();
  await expect(loginForm.usernameInput).toHaveValue(USERNAME);
  await expect(loginForm.wifInput).toHaveAttribute('placeholder', `WIF ${keyType} private key`);
}

test.describe('Safe storage session with the active key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.hbauth, keyType: KeyType.active } });

  test('LOGIN-KEY-01 — the avatar carries the key badge and names the active key, and the menu adds the posting key', async ({
    page
  }) => {
    await recordAvatarNames(page);
    await gotoPostLoggedIn(page);
    const avatar = new HomePage(page).profileAvatarButton;
    const badge = avatar.getByTestId('login-key-badge');

    await readKeysThroughMenu(page);
    await expect(avatar).toHaveAccessibleName(namePrefix(`${USERNAME} account menu, active key`));
    // Before the keys are read, only the account: never the posting key the session does not hold
    const names = await recordedAvatarNames(page);
    expect(names[0]).toBe(`${USERNAME} account menu`);
    expect(names.filter((name) => name.includes('posting'))).toEqual([]);
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('title', EN_MENU.active_key_badge);

    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId('login-authority-chip')).toHaveText(EN_MENU.key_type.active);
    await expect(menu.getByTestId('login-key-action')).toHaveText(EN_MENU.add_posting_key);
  });

  test('LOGIN-KEY-02 — the badge does not move the avatar at mobile or desktop width', async ({ page }) => {
    await gotoPostLoggedIn(page);
    const avatar = new HomePage(page).profileAvatarButton;
    const badge = avatar.getByTestId('login-key-badge');

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      await expect(badge).toBeVisible();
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

  test('LOGIN-KEY-03 — the key and the badge are translated', async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'pl', url: baseURL ?? '' }]);
    const plMenu = plBlog.navigation.user_menu;
    await gotoPostLoggedIn(page);
    const avatar = new HomePage(page).profileAvatarButton;

    await readKeysThroughMenu(page);
    await expect(avatar).toHaveAccessibleName(namePrefix(plMenu.account_menu_key.active.replace('{{username}}', USERNAME)));
    await expect(avatar.getByTestId('login-key-badge')).toHaveAttribute('title', plMenu.active_key_badge);
    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId('login-authority-chip')).toHaveText(plMenu.key_type.active);
    await expect(menu.getByTestId('login-key-action')).toHaveText(plMenu.add_posting_key);
  });
});

test.describe('Safe storage session with the posting key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.hbauth, keyType: KeyType.posting } });

  test('LOGIN-KEY-04 — no badge, the posting key named, and the menu adds the active key', async ({ page }) => {
    await gotoPostLoggedIn(page);
    const avatar = new HomePage(page).profileAvatarButton;

    await readKeysThroughMenu(page);
    await expect(avatar).toHaveAccessibleName(namePrefix(`${USERNAME} account menu, posting key`));
    await expect(avatar.getByTestId('login-key-badge')).toHaveCount(0);

    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId('login-authority-chip')).toHaveText(EN_MENU.key_type.posting);
    await expect(menu.getByTestId('login-key-action')).toHaveText(EN_MENU.add_active_key);
  });
});

test.describe('WIF session with the active key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.wif, keyType: KeyType.active } });

  test('LOGIN-KEY-06 — the badge names the active key, and the menu switches to the posting key', async ({ page }) => {
    await gotoPostLoggedIn(page);
    const avatar = new HomePage(page).profileAvatarButton;

    await expect(avatar).toHaveAccessibleName(`${USERNAME} account menu, active key`);
    await expect(avatar.getByTestId('login-key-badge')).toHaveAttribute('title', EN_MENU.active_key_badge);

    const menu = await openAccountMenu(page);
    const action = menu.getByTestId('login-key-action');
    await expect(action).toHaveText(EN_MENU.switch_to_posting_key);
    await action.click();
    await expectKeyLoginDialog(page, KeyType.posting);
  });
});

test.describe('WIF session with the posting key', () => {
  test.use({ authenticatedUser: { loginType: LoginType.wif, keyType: KeyType.posting } });

  test('LOGIN-KEY-07 — the menu leads to an active-key login of the account', async ({ page }) => {
    await gotoPostLoggedIn(page);
    await expect(new HomePage(page).profileAvatarButton.getByTestId('login-key-badge')).toHaveCount(0);

    const menu = await openAccountMenu(page);
    const action = menu.getByTestId('login-key-action');
    await expect(action).toHaveText(EN_MENU.log_in_with_active_key);
    await action.click();
    await expectKeyLoginDialog(page, KeyType.active);
  });
});

test.describe('Keychain session', () => {
  // Signed in with the active key: a signer is shown by name whatever key signed its login
  test.use({ authenticatedUser: { loginType: LoginType.keychain, keyType: KeyType.active } });

  test('LOGIN-KEY-05 — the signer is named, with no badge and no key action', async ({ page }) => {
    await gotoPostLoggedIn(page);
    const avatar = new HomePage(page).profileAvatarButton;

    await expect(avatar).toHaveAccessibleName(`${USERNAME} account menu, ${EN_MENU.login_method.keychain}`);
    await expect(avatar.getByTestId('login-key-badge')).toHaveCount(0);

    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId('login-authority-chip')).toHaveText(EN_MENU.login_method.keychain);
    await expect(menu.getByTestId('login-key-action')).toHaveCount(0);
  });
});
