import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { gotoLoggedIn } from '../support/postDisplayContext';
import { TIMEOUTS } from '../support/constants';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * Inside an Arabic line of the post editor, markdown and HTML syntax, URLs and inline code are
 * isolated: "**" stays on both sides of its word, the link keeps its brackets and its destination
 * reads left to right, tags and backticks stay in order, and the arrow keys move the caret in the
 * order the line is drawn. In the Arabic and the English UI alike, since the line takes its
 * direction from its own text.
 *
 * Fixture set: `loggedInUserSettings`, as postEditorPayoutRtl.spec.ts (the editor reads no other data).
 */

test.use({
  fixtureTestName: 'loggedInUserSettings',
  authenticatedUser: {}
});

const ARABIC_LINE = '**نص** [رابط](https://example.com) <b>x</b> `code`';

/** The horizontal centre of each character of `line`'s text, in text order. */
const glyphCentres = (line: Locator): Promise<number[]> =>
  line.evaluate((element) => {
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

/** The centres of the characters of `fragment`, the first occurrence after `from` in the line. */
function centresOf(centres: number[], fragment: string, from = 0): number[] {
  const start = ARABIC_LINE.indexOf(fragment, from);
  expect(start, `"${fragment}" in the line`).toBeGreaterThanOrEqual(0);
  return centres.slice(start, start + fragment.length);
}

function expectLeftToRight(centres: number[], fragment: string): void {
  const own = centresOf(centres, fragment);
  own.forEach((x, index) => {
    if (index > 0) {
      expect(x, `"${fragment[index]}" (${index}) of "${fragment}" is right of the one before it`).toBeGreaterThan(
        own[index - 1]
      );
    }
  });
}

async function typeArabicLine(page: Page): Promise<Locator> {
  await gotoLoggedIn(page, '/submit.html');
  const content = page.locator('div.cm-editor .cm-content').first();
  await expect(content).toBeVisible({ timeout: TIMEOUTS.HYDRATION });
  await content.click({ force: true });
  await page.keyboard.insertText(ARABIC_LINE);
  const line = content.locator('.cm-line').first();
  await expect(line).toHaveText(ARABIC_LINE);
  return line;
}

/** The left edge of the primary caret. */
const caretX = async (page: Page): Promise<number> => {
  const box = await page.locator('.cm-cursor-primary').boundingBox();
  expect(box, 'the caret is drawn').not.toBeNull();
  return box?.x ?? 0;
};

for (const locale of ['ar', 'en'] as const) {
  test.describe(`The editor's Arabic line in the ${locale} UI`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await setUiLocale(context, locale, baseURL);
    });

    test(`EDITOR-BIDI-01 (${locale}): markers, brackets, the URL, tags and code keep their order`, async ({
      page
    }) => {
      const line = await typeArabicLine(page);
      await expect(line).toHaveAttribute('dir', 'auto');
      const centres = await glyphCentres(line);
      const word = centresOf(centres, 'نص');
      const [opening, closing] = [centresOf(centres, '**'), centresOf(centres, '**', 4)];
      expect(Math.min(...opening), 'the opening "**" is right of its word').toBeGreaterThan(Math.max(...word));
      expect(Math.max(...closing), 'the closing "**" is left of its word').toBeLessThan(Math.min(...word));

      const linkText = centresOf(centres, 'رابط');
      const [open] = centresOf(centres, '[');
      const [close] = centresOf(centres, ']');
      expect(open, '"[" is right of the link text').toBeGreaterThan(Math.max(...linkText));
      expect(close, '"]" is left of the link text').toBeLessThan(Math.min(...linkText));
      expectLeftToRight(centres, '(https://example.com)');
      expect(Math.max(...centresOf(centres, '(https://example.com)')), 'the destination is left of "]"').toBeLessThan(
        close
      );
      expectLeftToRight(centres, '<b>');
      expectLeftToRight(centres, '</b>');
      expectLeftToRight(centres, '`code`');
    });

    test(`EDITOR-BIDI-02 (${locale}): the arrow keys move the caret in the drawn order`, async ({ page }) => {
      await typeArabicLine(page);
      await page.keyboard.press('End');
      // The line is right to left: its logical end is drawn at its left edge.
      const steps: number[] = [await caretX(page)];
      for (let step = 0; step < ARABIC_LINE.length; step++) {
        await page.keyboard.press('ArrowRight');
        steps.push(await caretX(page));
      }
      steps.forEach((x, index) => {
        if (index > 0) {
          expect(x, `ArrowRight ${index} does not move the caret left`).toBeGreaterThanOrEqual(steps[index - 1] - 1);
        }
      });
      expect(steps[steps.length - 1], 'the caret crossed the line').toBeGreaterThan(steps[0]);
    });
  });
}
