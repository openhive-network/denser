import type { Locator } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { fillPostBody, gotoSubmitLoggedIn } from '../support/postCreationContext';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * A block of a post or comment body takes one direction from its first strong character, so every
 * line of an Arabic paragraph reads right to left and is right-aligned, a line that starts with an
 * English word included (paragraphs keep their line breaks); an English paragraph beside it reads
 * left to right in the Arabic UI. Posts and comments render through the same renderer and styles
 * as the editor's live preview, which needs no recorded post.
 *
 * Fixtures: reuses `postCreate` (only the /submit.html page load hits the API).
 */

test.use({ fixtureTestName: 'postCreate', authenticatedUser: {} });

const ARABIC_PARAGRAPH = 'مرحبا بكم في المدونة\nDenser هو واجهة لمدونة Hive.';
const ENGLISH_PARAGRAPH = 'This paragraph is written in English.';

/** The right edge of each line of a paragraph, from the line boxes of its text. */
const lineRightEdges = (paragraph: Locator) =>
  paragraph.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const edges = new Map<number, number>();
    for (const rect of Array.from(range.getClientRects())) {
      const top = Math.round(rect.top);
      edges.set(top, Math.max(edges.get(top) ?? -Infinity, rect.right));
    }
    const style = getComputedStyle(element);
    const contentRight = element.getBoundingClientRect().right - parseFloat(style.paddingRight);
    return { contentRight, lines: Array.from(edges.values()) };
  });

test('POST-RTL-05: a line of an Arabic paragraph that starts with an English word stays right to left', async ({
  page,
  context,
  baseURL
}) => {
  await setUiLocale(context, 'ar', baseURL);
  await gotoSubmitLoggedIn(page);
  const editor = new PostEditorPage(page);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  await fillPostBody(page, `${ARABIC_PARAGRAPH}\n\n${ENGLISH_PARAGRAPH}`);

  const arabic = editor.getPreviewContainer.locator('p', { hasText: 'Denser' });
  const english = editor.getPreviewContainer.locator('p', { hasText: ENGLISH_PARAGRAPH });
  await expect(arabic).toBeVisible();
  await expect(english).toBeVisible();

  await expect(arabic).toHaveAttribute('dir', 'auto');
  expect(await arabic.evaluate((element) => getComputedStyle(element).direction)).toBe('rtl');
  expect(await arabic.evaluate((element) => getComputedStyle(element).unicodeBidi)).not.toBe('plaintext');
  const { contentRight, lines } = await lineRightEdges(arabic);
  expect(lines, 'the paragraph keeps its two lines').toHaveLength(2);
  for (const right of lines) {
    expect(Math.abs(right - contentRight), 'every line is right-aligned').toBeLessThanOrEqual(2);
  }

  expect(await english.evaluate((element) => getComputedStyle(element).direction)).toBe('ltr');
});
