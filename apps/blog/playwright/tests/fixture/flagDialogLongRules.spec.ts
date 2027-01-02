import type { Locator } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';
import {
  POST_DETAIL_AUTHOR,
  POST_DETAIL_PERMLINK,
  POST_DETAIL_COMMUNITY,
  gotoLoggedIn
} from '../support/postDisplayContext';

/**
 * Flagging a post shows the community's rules, which can take more room than the screen has: the
 * `loggedInPostDetail_longRules` recording gives the community ten of them, as big communities have.
 * The dialog has to stay on the screen, with its title and its buttons in view and the rules
 * scrolling between them.
 */

test.use({ fixtureTestName: 'loggedInPostDetail_longRules', authenticatedUser: {} });

const SCREENS = [
  { name: 'phone', width: 360, height: 640 },
  { name: 'laptop', width: 1366, height: 650 }
];

/** In view as a whole, and what a pointer at its centre hits */
async function expectUsable(element: Locator): Promise<void> {
  await expect(element).toBeInViewport({ ratio: 1 });
  const hitAtCentre = await element.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  expect(hitAtCentre).toBe(true);
}

for (const { name, width, height } of SCREENS) {
  test(`FLAG-DIALOG-01 [${name}]: with long community rules the title and the buttons are in view, the rules scroll`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height });
    await gotoLoggedIn(page, `/${POST_DETAIL_COMMUNITY}/@${POST_DETAIL_AUTHOR}/${POST_DETAIL_PERMLINK}/`);
    await new PostPage(page).waitForPostHydration();
    // The post's own flag button; each comment has one too
    await page.getByTestId('flag-post').first().click();

    const dialog = page.getByRole('alertdialog');
    const ok = dialog.getByTestId('flag-dialog-ok');
    const cancel = dialog.getByTestId('flag-dialog-cancel');
    const note = dialog.getByRole('textbox');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('flag-dialog-header')).toBeInViewport({ ratio: 1 });
    await expectUsable(ok);
    await expectUsable(cancel);

    await note.scrollIntoViewIfNeeded();
    await expectUsable(note);
    await expectUsable(ok);

    await cancel.click();
    await expect(dialog).toBeHidden();
  });
}

test('FLAG-DIALOG-02: the flag button has a name and opens the dialog from the keyboard', async ({ page }) => {
  await gotoLoggedIn(page, `/${POST_DETAIL_COMMUNITY}/@${POST_DETAIL_AUTHOR}/${POST_DETAIL_PERMLINK}/`);
  await new PostPage(page).waitForPostHydration();

  await page.getByRole('button', { name: 'Flag post' }).first().focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('alertdialog')).toBeVisible();
});
