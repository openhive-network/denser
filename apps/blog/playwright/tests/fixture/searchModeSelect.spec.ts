import type { Page } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { SearchPage } from '../support/pages/searchPage';
import { clickUntilOpen, tapUntilOpen, waitForFocusReturn } from '../support/uiPrimitives';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * The search-mode list on /search: every option shows its name and a description, in a list that
 * fits the screen, and the icon-only trigger names the current mode in a tooltip.
 *
 * Fixtures: reuses `searchRedirects`, whose HiveSense probe says AI search is off, so the AI option
 * is the disabled one.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- searchModeSelect
 */

test.use({ fixtureTestName: 'searchRedirects' });
test.skip(isRecordMode, 'replay-only: shares the searchRedirects recording');

const MODES = [
  { name: 'Posts', description: 'Posts whose text matches your words' },
  { name: 'AI search', description: 'Posts about what you mean. Unavailable right now.' },
  { name: 'Users', description: 'Accounts by name' },
  { name: 'User posts by topic', description: "One author's posts on a topic" },
  { name: 'Tags', description: 'Tags by name' }
];
const PHONE = { width: 390, height: 844 };
const PHONE_LANDSCAPE = { width: 844, height: 390 };
/** The closed trigger holds an icon, a chevron and its padding */
const MAX_TRIGGER_WIDTH_PX = 64;
/** Longer than the tooltip's hover delay */
const TOOLTIP_SETTLE_MS = 1000;

const modeList = (page: Page) => page.getByRole('listbox');

async function expectListFitsScreen(page: Page) {
  const list = modeList(page);
  const screen = page.viewportSize();
  // Polled: the list is positioned a frame after it mounts
  await expect
    .poll(async () => {
      const box = await list.boundingBox();
      return (
        !!box &&
        !!screen &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= screen.width &&
        box.y + box.height <= screen.height
      );
    })
    .toBe(true);
  const clippedTexts = await list
    .locator('[role="option"], [role="option"] span')
    .evaluateAll(
      (elements) => elements.filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth).length
    );
  expect(clippedTexts, 'texts wider than their box').toBe(0);
  const pageOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(pageOverflow, 'sideways scroll of the page').toBe(0);
}

test.describe('Search-mode list, mouse', () => {
  test('SEARCH-MODE-01 — the options show a name and a description, and picking one switches the mode', async ({
    page
  }) => {
    const searchPage = new SearchPage(page);
    const trigger = searchPage.modeSelectTrigger;
    const list = modeList(page);
    await searchPage.goto();

    await clickUntilOpen(trigger, list);
    const options = list.getByRole('option');
    await expect(options).toHaveCount(MODES.length);
    for (const [index, { name, description }] of MODES.entries()) {
      const option = options.nth(index);
      await expect(option.getByText(name, { exact: true })).toBeVisible();
      await expect(option.getByText(description, { exact: true })).toBeVisible();
      await expect(option).toHaveAccessibleName(name);
      await expect(option).toHaveAccessibleDescription(description);
    }
    await expect(searchPage.modeAi).toHaveAttribute('aria-disabled', 'true');

    await searchPage.modeTag.click();
    await waitForFocusReturn(list, trigger);
    await expect(searchPage.searchInput).toHaveAttribute('placeholder', 'Search tags...');
    await expect(trigger).toHaveAccessibleName('Search mode: Tags');
    await expect(trigger).toHaveText('');
    expect((await trigger.boundingBox())?.width).toBeLessThan(MAX_TRIGGER_WIDTH_PX);
  });

  test('SEARCH-MODE-02 — the trigger tooltip names the mode and stays closed while and after the list is open', async ({
    page
  }) => {
    const searchPage = new SearchPage(page);
    const trigger = searchPage.modeSelectTrigger;
    const list = modeList(page);
    const tooltip = page.getByRole('tooltip');
    await searchPage.goto();

    await expect(async () => {
      await page.mouse.move(0, 0);
      await trigger.hover();
      await expect(tooltip).toHaveText('Search mode: Posts', { timeout: 2000 });
    }).toPass();
    // The tooltip repeats the trigger's name, so it is not its description too
    await expect(trigger).toHaveAccessibleDescription('');

    await trigger.click();
    await expect(list).toBeVisible();
    await expect(tooltip).toHaveCount(0);

    await searchPage.modeAccount.click();
    await waitForFocusReturn(list, trigger);
    await page.waitForTimeout(TOOLTIP_SETTLE_MS);
    await expect(tooltip).toHaveCount(0);

    await trigger.hover();
    await expect(tooltip).toHaveText('Search mode: Users');
  });
});

test.describe('Search-mode list, touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  for (const locale of ['en', 'es', 'ar']) {
    test(`SEARCH-MODE-03 [${locale}] — the list fits a phone screen and a tap picks a mode without a tooltip`, async ({
      page,
      baseURL
    }) => {
      await setUiLocale(page.context(), locale, baseURL);
      const searchPage = new SearchPage(page);
      const trigger = searchPage.modeSelectTrigger;
      const list = modeList(page);
      await searchPage.goto();

      await tapUntilOpen(trigger, list);
      await expectListFitsScreen(page);
      const placeholder = await searchPage.searchInput.getAttribute('placeholder');

      await searchPage.modeTag.tap();
      await waitForFocusReturn(list, trigger);
      await expect(searchPage.searchInput).not.toHaveAttribute('placeholder', placeholder ?? '');
      await page.waitForTimeout(TOOLTIP_SETTLE_MS);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
    });
  }

  test('SEARCH-MODE-04 — in phone landscape the list stays on screen and its last option can be reached', async ({
    page
  }) => {
    await page.setViewportSize(PHONE_LANDSCAPE);
    const searchPage = new SearchPage(page);
    const list = modeList(page);
    await searchPage.goto();

    await tapUntilOpen(searchPage.modeSelectTrigger, list);
    await expectListFitsScreen(page);

    await searchPage.modeTag.scrollIntoViewIfNeeded();
    await expect(searchPage.modeTag).toBeInViewport({ ratio: 1 });
    await searchPage.modeTag.tap();
    await expect(searchPage.searchInput).toHaveAttribute('placeholder', 'Search tags...');
  });
});
