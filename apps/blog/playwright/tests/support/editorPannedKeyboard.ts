import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { cursorLine } from './editorRotation';

/*
 * A phone in landscape is wide enough (from 768 px) for the fixed-height editor, which scrolls its
 * own text. With the on-screen keyboard open the browser shrinks the visual viewport and pans it
 * down the layout viewport; typing on a line the user sees must then move neither the page nor the
 * editor, though the line lies below the visual viewport's height from the layout viewport's top.
 */

/** A phone in landscape, wide enough for the fixed-height editor: the layout viewport */
export const WIDE_LANDSCAPE_VIEWPORT = { width: 844, height: 390 } as const;
/** The visual viewport the keyboard leaves, panned down the layout viewport */
const KEYBOARD_OPEN_VISUAL_VIEWPORT = { offsetTop: 180, height: 150 } as const;
/** Where the editor's top sits in the layout viewport, so its text covers the visual viewport */
const EDITOR_TOP_PX = 150;
const EDITOR_TEXT_SCROLL_PX = 400;
/** An Android UA makes CodeMirror take its input through an EditContext, as on a phone */
export const ANDROID_CHROME_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 12; SM-N975F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
/** A tapped line lies this far inside the visual viewport */
const LINE_INSET_PX = 6;
const TYPED_LETTER = 'a';

/**
 * Makes the page read the visual viewport of an open keyboard, `KEYBOARD_OPEN_VISUAL_VIEWPORT`.
 * Headless Chrome opens no keyboard, and the page allows no pinch zoom, so nothing else shrinks
 * the visual viewport without the layout viewport and pans it down.
 */
export const openModelledKeyboard = (page: Page) =>
  page.evaluate(({ offsetTop, height }) => {
    Object.defineProperty(VisualViewport.prototype, 'offsetTop', { configurable: true, get: () => offsetTop });
    Object.defineProperty(VisualViewport.prototype, 'height', { configurable: true, get: () => height });
    window.visualViewport?.dispatchEvent(new Event('resize'));
  }, KEYBOARD_OPEN_VISUAL_VIEWPORT);

/** Scrolls the page and the editor's text so the text covers the visual viewport of the open keyboard */
export async function placeEditorUnderKeyboard(content: Locator): Promise<void> {
  await expect(async () => {
    const editor = await content.evaluate(
      (el, { editorTop, textScroll }) => {
        const scroller = el.closest('.cm-scroller');
        if (!scroller) return null;
        scroller.scrollTop = textScroll;
        window.scrollBy(0, scroller.getBoundingClientRect().top - editorTop);
        const rect = scroller.getBoundingClientRect();
        return { top: rect.top, bottom: rect.top + scroller.clientHeight, scrollTop: scroller.scrollTop };
      },
      { editorTop: EDITOR_TOP_PX, textScroll: EDITOR_TEXT_SCROLL_PX }
    );
    const { offsetTop, height } = KEYBOARD_OPEN_VISUAL_VIEWPORT;
    expect(editor?.scrollTop, 'the editor scrolls its own text').toBe(EDITOR_TEXT_SCROLL_PX);
    expect(editor?.top ?? Infinity, 'the editor starts above the visual viewport').toBeLessThanOrEqual(offsetTop);
    expect(editor?.bottom ?? 0, 'the editor ends below the visual viewport').toBeGreaterThanOrEqual(offsetTop + height);
  }).toPass();
}

const scrollPositions = (content: Locator) =>
  content.evaluate((el) => ({ page: window.scrollY, editor: el.closest('.cm-scroller')?.scrollTop ?? NaN }));

/** One frame after the next, by when the editor has taken in the input and measured and scrolled for it */
const afterTwoFrames = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/**
 * Taps an empty line the user sees, in the middle of the visual viewport or just above the
 * keyboard, and types a letter on it: neither the page nor the editor moves, and the cursor stays
 * in the visual viewport.
 */
export async function typeOnVisibleEmptyLines(page: Page, content: Locator): Promise<void> {
  const { offsetTop, height } = KEYBOARD_OPEN_VISUAL_VIEWPORT;
  const band = { top: offsetTop + LINE_INSET_PX, bottom: offsetTop + height - LINE_INSET_PX };
  for (const where of ['middle', 'above the keyboard'] as const) {
    const target = await content.evaluate(
      (el, { band, last }) => {
        const lines = [...el.querySelectorAll('.cm-line')]
          .filter((line) => line.textContent === '')
          .map((line) => line.getBoundingClientRect())
          .filter((rect) => rect.height > 0 && rect.top >= band.top && rect.bottom <= band.bottom);
        const rect = last ? lines.at(-1) : lines[Math.floor(lines.length / 2)];
        return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
      },
      { band, last: where === 'above the keyboard' }
    );
    expect(target, `an empty line in the ${where} of the visual viewport`).not.toBeNull();
    if (!target) return;
    await page.touchscreen.tap(target.x, target.y);
    await expect.poll(async () => (await cursorLine(page))?.text, 'the cursor is on the tapped empty line').toBe('');
    // The editor takes the tap's selection from the selectionchange event that follows it
    await afterTwoFrames(page);
    const before = await scrollPositions(content);

    await page.keyboard.insertText(TYPED_LETTER);
    await expect.poll(async () => (await cursorLine(page))?.text, 'the letter goes in at the cursor').toBe(TYPED_LETTER);
    await afterTwoFrames(page);

    expect(await scrollPositions(content), `typing ${where} moves neither the page nor the editor`).toEqual(before);
    const line = await cursorLine(page);
    expect(line?.top ?? -1, 'the cursor stays below the top of the visual viewport').toBeGreaterThanOrEqual(offsetTop);
    expect(line?.bottom ?? Infinity, 'the cursor stays above the keyboard').toBeLessThanOrEqual(offsetTop + height);
  }
}
