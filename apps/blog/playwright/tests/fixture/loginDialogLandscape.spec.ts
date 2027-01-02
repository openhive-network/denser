import type { Page } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { TIMEOUTS } from '../support/constants';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { clickUntilOpen } from '../support/uiPrimitives';

/**
 * The sign-in dialog on a phone in landscape: it takes nearly the full height and scrolls as a whole,
 * its form never scrolls in a small box of its own. Taller screens keep the form's own cap.
 *
 * Opens the dialog from the trending feed and reads no other chain data, so it reuses the trending
 * feed recording, as loginMethodInfo.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- loginDialogLandscape
 */

test.skip(isRecordMode, 'replay-only: shares the homeMainPage recording');
test.use({ fixtureTestName: 'homeMainPage' });

const LANDSCAPE_PHONES = [
  { width: 915, height: 412 },
  { width: 844, height: 390 }
] as const;
// The dialog's margin to the screen's edges, both together, on a short screen (1rem)
const SHORT_SCREEN_MARGIN_PX = 16;

async function openLoginDialog(page: Page): Promise<LoginForm> {
  const loginForm = new LoginForm(page);
  await page.goto('/trending', { waitUntil: 'domcontentloaded' });
  await clickUntilOpen(new HomePage(page).loginBtn, loginForm.usernameInput);
  await expect(loginForm.otherSignInOptionsButton).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  return loginForm;
}

function scrollBoxOf(page: Page) {
  return page.getByTestId('login-dialog').evaluate((dialog) => {
    const form = dialog.querySelector('[data-testid="sign-in-form-frame"]');
    const actions = dialog.querySelector('[data-testid="sign-in-actions"]');
    const rect = dialog.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      dialogScrolls: dialog.scrollHeight > dialog.clientHeight + 1,
      formScrolls: form ? form.scrollHeight > form.clientHeight + 1 : null,
      formMaxHeight: form ? getComputedStyle(form).maxHeight : null,
      buttonsPosition: actions ? getComputedStyle(actions).position : null
    };
  });
}

for (const viewport of LANDSCAPE_PHONES) {
  test(`LOGIN-LANDSCAPE-01 [${viewport.width}x${viewport.height}]: the dialog fills the height and its form scrolls with it`, async ({
    page
  }) => {
    await page.setViewportSize(viewport);
    await openLoginDialog(page);
    const box = await scrollBoxOf(page);

    expect(box.formScrolls).toBe(false);
    expect(box.formMaxHeight).toBe('none');
    expect(box.buttonsPosition).toBe('static');
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(viewport.height);
    // The safe storage view is taller than a landscape phone: the dialog takes the height it is given
    expect(box.dialogScrolls).toBe(true);
    expect(box.height).toBeGreaterThanOrEqual(viewport.height - SHORT_SCREEN_MARGIN_PX - 1);
  });
}

test('LOGIN-LANDSCAPE-02 [1280x800]: on a taller screen the form keeps its own cap', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openLoginDialog(page);
  const box = await scrollBoxOf(page);

  expect(box.formMaxHeight).not.toBe('none');
  expect(box.buttonsPosition).toBe('sticky');
  expect(box.dialogScrolls).toBe(false);
});
