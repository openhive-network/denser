import type { Locator } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';
import { waitForFocusReturn } from '../support/uiPrimitives';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * An English post read in the Arabic (right-to-left) UI: its lists and quote take their direction
 * from their text, so markers and the quote border sit on the left; code blocks are left to right;
 * Latin tags read "#tag"; the English title reads left to right; the amounts of the payout breakdown and of the voter list are kept left to
 * right ("148.90 US$", not "$US 148.90").
 *
 * Fixture set: `postDetail_footerPopovers`, as postFooterPopovers.spec.ts.
 */

test.use({ fixtureTestName: 'postDetail_footerPopovers' });

const POST_URL = '/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit/';

const direction = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).direction);

test.describe('An English post in the Arabic UI', () => {
  let postPage: PostPage;

  test.beforeEach(async ({ page, context, baseURL }) => {
    postPage = new PostPage(page);
    await setUiLocale(context, 'ar', baseURL);
    await page.goto(POST_URL, { waitUntil: 'load' });
    await postPage.waitForPostHydration();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.waitForLoadState('networkidle');
  });

  // The post's body has the list and the code block, a comment the quote
  test('POST-RTL-01: lists, quotes and code blocks read left to right', async ({ page }) => {
    const list = postPage.articleBody.locator('ul').first();
    const quote = page.locator('.prose blockquote').first();
    const code = postPage.articleBody.locator('pre').first();

    expect(await direction(list)).toBe('ltr');
    expect(await direction(quote)).toBe('ltr');
    expect(await direction(code)).toBe('ltr');
    const quoteBorder = await quote.evaluate((element) => {
      const style = getComputedStyle(element);
      return { left: style.borderLeftWidth, right: style.borderRightWidth };
    });
    expect(quoteBorder.right).toBe('0px');
    expect(quoteBorder.left).not.toBe('0px');
  });

  test('POST-RTL-02: a Latin tag reads "#tag"', async () => {
    const tag = postPage.hashtagsPosts.locator('a').first();
    await expect(tag).toHaveText(/^#[a-z0-9-]+$/);
    expect(await direction(tag)).toBe('ltr');
  });

  test('POST-RTL-03: popover amounts are kept left to right', async ({ page }) => {
    const footerStats = page.locator('[data-testid="author-data-post-footer"]');
    const payoutTrigger = footerStats.getByRole('button', { name: /148\.90/ });
    await payoutTrigger.focus();
    await page.keyboard.press('Enter');
    const pastPayout = postPage.footerPayoutsTooltip.locator('bdi[dir="ltr"]').first();
    await expect(pastPayout).toContainText('148.90');
    await expect(pastPayout).toContainText('US$');
    await page.keyboard.press('Escape');
    await waitForFocusReturn(postPage.footerPayoutsTooltip, payoutTrigger);

    await postPage.postFooterVotes.focus();
    await page.keyboard.press('Enter');
    await expect(postPage.postVoterList.locator('li').first().locator('bdi[dir="ltr"]')).toContainText('US$');
  });

  test('POST-RTL-04: the English title reads left to right', async () => {
    await expect(postPage.articleTitle).toHaveAttribute('dir', 'auto');
    expect(await direction(postPage.articleTitle)).toBe('ltr');
  });
});
