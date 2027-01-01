import type { Locator, Page } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { TIMEOUTS } from '../support/constants';
import { LoginForm } from '../support/pages/loginForm';
import { clickUntilOpen } from '../support/uiPrimitives';

/**
 * The sign-in form on a screen too low for all of it, in the dialog and on /login: the three fields and
 * both buttons are in view as it opens, and the options between them scroll under the buttons.
 *
 * Reads no chain data but the trending feed's, so it reuses that recording, as loginDialogLandscape.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- loginFormButtons
 */

test.skip(isRecordMode, 'replay-only: shares the homeMainPage recording');
test.use({ fixtureTestName: 'homeMainPage' });

// What the browser's own bars leave of the screen
const SCREENS = [
  { name: 'small phone', width: 375, height: 548 },
  { name: 'phone', width: 390, height: 664 },
  { name: 'laptop', width: 1366, height: 650 }
] as const;

const PLACES = {
  dialog: async (page: Page, loginForm: LoginForm) => {
    await page.goto('/trending', { waitUntil: 'domcontentloaded' });
    // The header has a sign-in button of its own for phones
    const signInButton = page.getByTestId(/^login-btn(-mobile)?$/).filter({ visible: true });
    await clickUntilOpen(signInButton, loginForm.usernameInput);
  },
  '/login': async (page: Page) => {
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
  }
} as const;

async function edgesOf(locator: Locator): Promise<{ top: number; bottom: number }> {
  return locator.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top, bottom };
  });
}

for (const [place, open] of Object.entries(PLACES)) {
  for (const { name, ...viewport } of SCREENS) {
    test(`LOGIN-BUTTONS-01 [${place}, ${name}]: the fields and the buttons are in view, the options scroll between them`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      const loginForm = new LoginForm(page);
      await open(page, loginForm);
      await expect(loginForm.saveSignInButton).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
      const frame = page.getByTestId('sign-in-form-frame');
      const actions = page.getByTestId('sign-in-actions');
      const sessionTime = page.getByTestId('session-time');

      for (const control of [
        loginForm.usernameInput,
        loginForm.wifInput,
        loginForm.passwordInput,
        loginForm.saveSignInButton,
        loginForm.otherSignInOptionsButton
      ]) {
        await expect(control).toBeInViewport({ ratio: 1 });
      }
      expect((await edgesOf(loginForm.passwordInput)).bottom).toBeLessThanOrEqual((await edgesOf(actions)).top);
      expect(await frame.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);

      // A control reached with the keyboard is not left behind the buttons
      await page.getByTestId('session-time-select').focus();
      expect((await edgesOf(page.getByTestId('session-time-select'))).bottom).toBeLessThanOrEqual(
        (await edgesOf(actions)).top
      );

      await frame.evaluate((element) => element.scrollTo(0, element.scrollHeight));
      expect((await edgesOf(sessionTime)).bottom).toBeLessThanOrEqual((await edgesOf(actions)).top);
      await expect(loginForm.otherSignInOptionsButton).toBeInViewport({ ratio: 1 });
    });
  }
}
