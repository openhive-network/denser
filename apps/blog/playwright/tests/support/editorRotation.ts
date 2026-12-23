import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * A phone rotated with the on-screen keyboard open, for the editors' phone layout. Headless Chrome
 * opens no keyboard, so the viewport shrinks to the part of the screen the keyboard leaves.
 */
export const PORTRAIT_KEYBOARD_OPEN_VIEWPORT = { width: 390, height: 450 } as const;
/** Under 768 px wide, as the post editor's tabs show, and too short for the chrome to stick */
export const LANDSCAPE_KEYBOARD_OPEN_VIEWPORT = { width: 740, height: 170 } as const;

/** A long text to put in an editor: enough lines that the cursor can sit in the middle of it */
export function longEditorText(paragraphs = 40): string {
  return Array.from(
    { length: paragraphs },
    (_, i) => `Paragraph ${i + 1} of a long text, long enough to wrap on a phone screen.`
  ).join('\n\n');
}

const siteHeaderBottom = (page: Page) =>
  page
    .locator('header')
    .first()
    .evaluate((el) => Math.max(0, el.getBoundingClientRect().bottom));

/** The bottom of `toolbar` while it is stuck above the text, else 0 */
const stuckToolbarBottom = (toolbar: Locator) =>
  toolbar.evaluate((el) => {
    const holder = el.parentElement ?? el;
    return getComputedStyle(holder).position === 'sticky' ? Math.max(0, el.getBoundingClientRect().bottom) : 0;
  });

/**
 * The cursor: the text of its line, which can wrap over several rows on a phone, and the top and
 * bottom of the cursor itself in the viewport
 */
export const cursorLine = (page: Page) =>
  page.evaluate(() => {
    const selection = getSelection();
    const node = selection?.focusNode;
    const line = (node instanceof Element ? node : node?.parentElement)?.closest('.cm-line');
    if (!selection?.rangeCount || !line) return null;
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(false);
    const rects = range.getClientRects();
    const rect = rects.length > 0 ? rects[rects.length - 1] : line.getBoundingClientRect();
    return { text: line.textContent ?? '', top: rect.top, bottom: rect.bottom };
  });

/**
 * Scrolls `content` so that its middle shows below the chrome stuck at the top, taps the line
 * there and types `marker` into it, which leaves the cursor in the middle of the text.
 */
export async function placeCursorMidText(page: Page, content: Locator, marker: string): Promise<void> {
  let target: { x: number; y: number } | null = null;
  // Retried while the page still moves under the scroll: the editor and the content around it settling
  await expect(async () => {
    target = await content.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      window.scrollTo(0, window.scrollY + rect.top + rect.height / 2 - window.innerHeight / 2);
      const middle = window.innerHeight * 0.6;
      const line = [...el.querySelectorAll('.cm-line')]
        .map((l) => l.getBoundingClientRect())
        .find((r) => r.height > 0 && r.top <= middle && r.bottom >= middle);
      return line ? { x: line.left + line.width / 2, y: middle } : null;
    });
    expect(target, 'a line of text in the middle of the screen').not.toBeNull();
  }).toPass();
  if (!target) return;
  const { x, y } = target;
  await page.touchscreen.tap(x, y);
  await page.keyboard.insertText(marker);
  await expect.poll(async () => (await cursorLine(page))?.text ?? '').toContain(marker);
}

/**
 * Turns the phone to `viewport` with the keyboard kept open, then checks the line with `marker`
 * holds the cursor and shows between the chrome stuck above the text (the site header, and
 * `toolbar` while it sticks) and the keyboard.
 */
export async function rotateAndExpectCursorInView(
  page: Page,
  viewport: { width: number; height: number },
  toolbar: Locator,
  marker: string
): Promise<void> {
  await page.setViewportSize(viewport);
  await expect
    .poll(
      async () => {
        const line = await cursorLine(page);
        if (!line?.text.includes(marker)) return 'the cursor left the typed line';
        const top = Math.max(await siteHeaderBottom(page), await stuckToolbarBottom(toolbar));
        if (line.top < top) return `the cursor line is ${top - line.top}px under the chrome at the top`;
        if (line.bottom > viewport.height) return `the cursor line is ${line.bottom - viewport.height}px under the keyboard`;
        return 'in view';
      },
      { message: `the cursor line shows above the keyboard at ${viewport.width}x${viewport.height}` }
    )
    .toBe('in view');
}
