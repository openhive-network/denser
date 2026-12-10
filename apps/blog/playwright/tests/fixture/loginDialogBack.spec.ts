import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';
import { openLoginDialog } from '../support/litePasskeyContext';

/**
 * The browser's Back with the Login dialog open (Android's system Back gesture is the same history
 * traversal), on the `postDetail` recording, opened after a page outside Denser.
 *
 *   LOGIN-BACK-01 – Back closes the dialog and the post stays
 *   LOGIN-BACK-02 – closing with X or Escape adds no history: one Back leaves the post
 */

test.use({ fixtureTestName: 'postDetail' });

const POST_URL = '/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit/';
const PREVIOUS_PAGE = 'data:text/html,previous';

async function openPost(page: Page) {
  await page.goto(PREVIOUS_PAGE);
  await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });
  await new PostPage(page).waitForPostHydration();
  return page.evaluate(() => window.history.length);
}

test('LOGIN-BACK-01: Back closes the Login dialog and the post stays', async ({ page }) => {
  await openPost(page);
  const url = page.url();
  const dialog = await openLoginDialog(page);

  await page.goBack();

  await expect(dialog).toBeHidden();
  expect(page.url()).toBe(url);
  await expect(page.getByTestId('login-btn')).toBeVisible();
});

test('LOGIN-BACK-02: closing the Login dialog with X or Escape adds no history', async ({ page }) => {
  const historyLength = await openPost(page);

  for (let round = 0; round < 3; round += 1) {
    const dialog = await openLoginDialog(page);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await openLoginDialog(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  await expect.poll(() => page.evaluate(() => window.history.state?.__dialogEntry)).toBeUndefined();
  expect(await page.evaluate(() => window.history.length)).toBe(historyLength + 1);

  await page.goBack();
  expect(page.url()).toBe(PREVIOUS_PAGE);
});
