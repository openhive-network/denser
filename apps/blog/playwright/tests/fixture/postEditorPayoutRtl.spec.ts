import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { AdvancedSettingsModal } from '../support/pages/advancedSettingsModal';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { gotoLoggedIn } from '../support/postDisplayContext';
import { TIMEOUTS } from '../support/constants';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * The editor's payout texts in the Arabic (right-to-left) UI: "50% HBD / 50% HP" reads as one left to
 * right unit after its Arabic label, "100%" stays whole in the power-up option, the radio groups follow
 * the UI direction and the beneficiary account fields stay left to right, "@" next to the name, as
 * does the author field once it holds a name.
 *
 * Fixture set: `loggedInUserSettings`, as loggedInUserSettings.spec.ts (the editor reads no other data).
 */

test.use({
  fixtureTestName: 'loggedInUserSettings',
  authenticatedUser: {}
});

const PAYOUT_SPLIT = '50% HBD / 50% HP';

/** The horizontal centre of each character of `locator`'s text, in text order. */
const glyphCentres = (locator: Locator): Promise<number[]> =>
  locator.evaluate((element) => {
    const centres: number[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let index = 0; index < (node.textContent ?? '').length; index++) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const box = range.getBoundingClientRect();
        centres.push(box.left + box.width / 2);
      }
    }
    return centres;
  });

/** Every character of `text` inside `locator` sits right of the one before it. */
async function expectLeftToRight(locator: Locator, text: string): Promise<void> {
  const content = (await locator.textContent()) ?? '';
  const start = content.indexOf(text);
  expect(start, `"${text}" in "${content}"`).toBeGreaterThanOrEqual(0);
  const centres = (await glyphCentres(locator)).slice(start, start + text.length);
  centres.forEach((x, index) => {
    if (index > 0 && text[index] !== ' ') {
      expect(x, `"${text[index]}" (${index}) of "${text}" is right of the glyph before it`).toBeGreaterThan(
        centres[index - 1]
      );
    }
  });
}

async function openAdvancedSettings(page: Page): Promise<AdvancedSettingsModal> {
  const editor = new PostEditorPage(page);
  await expect(editor.getAdvancedSettingsButton).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  await editor.getAdvancedSettingsButton.click();
  const advanced = new AdvancedSettingsModal(page);
  await expect(advanced.advancedSettingsTitleElement).toBeVisible();
  return advanced;
}

test.describe('The editor payout texts in the Arabic UI', () => {
  test.beforeEach(async ({ page, context, baseURL }) => {
    await setUiLocale(context, 'ar', baseURL);
    await gotoLoggedIn(page, '/submit.html');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  });

  test('EDITOR-RTL-01: the Publishing summary keeps "50% HBD / 50% HP" left to right', async ({ page }) => {
    const summary = new PostEditorPage(page).getAuthorRewardsDescription;
    await expect(summary).toContainText(PAYOUT_SPLIT, { timeout: TIMEOUTS.HYDRATION });
    await expectLeftToRight(summary, PAYOUT_SPLIT);
  });

  test('EDITOR-RTL-02: Advanced settings follow the UI direction and keep the amounts whole', async ({
    page
  }) => {
    const advanced = await openAdvancedSettings(page);
    const dialog = page.getByRole('dialog');

    const radioGroups = dialog.getByRole('radiogroup');
    await expect(radioGroups).toHaveCount(2);
    for (const group of await radioGroups.all()) {
      await expect(group).toHaveAttribute('dir', 'rtl');
    }

    await expectLeftToRight(advanced.payoutTypeOptionLabel('50%'), PAYOUT_SPLIT);
    await expectLeftToRight(advanced.payoutTypeOptionLabel('100%'), '100%');
    const defaultLine = dialog.locator('span').filter({ has: page.locator('bdi', { hasText: PAYOUT_SPLIT }) });
    await expect(defaultLine).toHaveCount(1);
    await expectLeftToRight(defaultLine, PAYOUT_SPLIT);

    await advanced.addBeneficiarAccount.click();
    await expect(advanced.addBeneficiarAccountNameInput).toHaveAttribute('dir', 'ltr');
    // The "@" sits at the field's left edge, so the name has to start there as well
    expect(
      await advanced.addBeneficiarAccountNameInput.evaluate((input) => getComputedStyle(input).direction)
    ).toBe('ltr');
  });

  test('EDITOR-RTL-04: the author field is left to right with a name and keeps the UI direction empty', async ({
    page
  }) => {
    const author = new PostEditorPage(page).getAuthorInput;
    await expect(author).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
    const direction = () => author.evaluate((input) => getComputedStyle(input).direction);

    await expect(author).not.toHaveAttribute('dir');
    expect(await direction()).toBe('rtl');

    await author.fill('grimm');
    await expect(author).toHaveAttribute('dir', 'ltr');
    expect(await direction()).toBe('ltr');

    await author.fill('');
    await expect(author).not.toHaveAttribute('dir');
    expect(await direction()).toBe('rtl');
  });
});

test('EDITOR-RTL-03: in en the Advanced settings radio groups stay left to right', async ({ page }) => {
  await gotoLoggedIn(page, '/submit.html');
  await openAdvancedSettings(page);
  const radioGroups = page.getByRole('dialog').getByRole('radiogroup');
  await expect(radioGroups).toHaveCount(2);
  for (const group of await radioGroups.all()) {
    await expect(group).toHaveAttribute('dir', 'ltr');
  }
});
