import type { Server } from 'node:http';
import { test, expect } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub } from '../support/walletApiStub';

/**
 * The avatar is both the account menu's trigger and the Resource Credits tooltip's. Closing the menu
 * hands focus back to the avatar, which must not open the tooltip; the user's own Tab to it still
 * does. Reads come from the stub node (support/walletApiStub.ts).
 */

const HYDRATION_TIMEOUT = 30_000;
const WIDE = { width: 1280, height: 800 };
const TOOLTIP_WAIT_MS = 1000;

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

test('WALLET-MENU-TOOLTIP-01 — closing the account menu does not open the avatar tooltip; Tab to the avatar still does', async ({
  page
}) => {
  await page.setViewportSize(WIDE);
  await logInAsStubAccount(page, { loginType: 'hbauth', keyType: 'active' });
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);

  const avatar = page.getByTestId('profile-avatar-button');
  const menu = page.getByRole('menu');
  const tooltip = page.getByRole('tooltip');
  await expect(async () => {
    await avatar.click();
    await expect(menu).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });

  await page.mouse.move(0, WIDE.height - 1);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  // The menu hands focus back to the avatar, which must not count as the user focusing it
  await expect(avatar).toBeFocused();
  await page.waitForTimeout(TOOLTIP_WAIT_MS);
  await expect(tooltip).toHaveCount(0);

  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(avatar).toBeFocused();
  await expect(tooltip).toBeVisible();
});
