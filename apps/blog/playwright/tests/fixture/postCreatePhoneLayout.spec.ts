import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { serveImages } from '../support/bodyImages';
import { MOBILE_VIEWPORT } from '../support/layoutShift';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { gotoSubmitLoggedIn } from '../support/postCreationContext';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';
import {
  LANDSCAPE_KEYBOARD_OPEN_VIEWPORT,
  PORTRAIT_KEYBOARD_OPEN_VIEWPORT,
  longEditorText,
  placeCursorMidText,
  rotateAndExpectCursorInView
} from '../support/editorRotation';
import {
  ANDROID_CHROME_USER_AGENT,
  WIDE_LANDSCAPE_VIEWPORT,
  openModelledKeyboard,
  placeEditorUnderKeyboard,
  typeOnVisibleEmptyLines
} from '../support/editorPannedKeyboard';

/**
 * Post creation on a phone (below 768 px): the editor and the preview grow with their content and
 * only the page scrolls, the formatting toolbar sticks below the site header, and Write / Preview
 * tabs show one of the two at a time. From 768 px up the fixed-height editor and the side-by-side
 * preview stay as they were. Under an Android user agent CodeMirror takes its input through an
 * EditContext, and a cursor on an empty line must report that line as its bounds: Chrome scrolls
 * the reported bounds into view while the on-screen keyboard is open. The tabs stick below the
 * site header, above the toolbar, and each tab returns to the page position it was left at. On a
 * visual viewport too short for them (a phone in landscape with the keyboard open) they scroll
 * with the page, leaving the room to the text. Rotating the phone with the keyboard open leaves the
 * cursor line in view, and the tabs and toolbar stuck again back in portrait. A phone in landscape
 * wide enough for the fixed-height editor, with the keyboard open and the visual viewport panned
 * down, keeps the page and the editor still while the user types on a line in view.
 *
 * Re-uses the `postCreate` fixture set; the proxied images are served locally.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- postCreatePhoneLayout.spec
 */

test.use({ fixtureTestName: 'postCreate', authenticatedUser: {} });

const PARAGRAPH_COUNT = 40;
const IMAGE_POSITIONS = new Set([10, 25]);
const LAST_LINE = `Paragraph ${PARAGRAPH_COUNT} closes the document.`;
const SWIPE_STEPS = 10;
const SWIPE_STEP_PX = 30;
const DESKTOP_VIEWPORT = { width: 1280, height: 800 } as const;
const DESKTOP_EDITOR_HEIGHT_PX = 500;
const SHOWN_HEADER_PX = 64;
const HIDDEN_HEADER_VISIBLE_PX = 8;
const SCROLL_DOWN_PX = 1500;
const SCROLL_UP_PX = 200;
const EDITOR_SCROLL_PX = 1500;
/** The part of the screen, below the stuck toolbar, where the test taps an empty line */
const TAP_BAND = { from: 300, to: 700 } as const;
const CARET_TOLERANCE_PX = 2;
/** The editor is loaded on the client after the page */
const EDITOR_READY_MS = 30_000;
/** The stuck Write / Preview tabs, between the site header and the toolbar */
const PHONE_TABS_PX = 48;
const SCROLL_RESTORE_TOLERANCE_PX = 3;
/** The tabs' transition as they follow the site header */
const TAB_SLIDE_MS = 500;
/** A phone in landscape, under 768 px wide, as the tabs show */
const LANDSCAPE_VIEWPORT = { width: 740, height: 360 } as const;
const MIN_VISIBLE_TEXT_LINES = 2;
const TYPED_TEXT = 'typed in landscape';

function longBodyWithImages(): string {
  const blocks = ['# Phone layout'];
  for (let i = 1; i <= PARAGRAPH_COUNT; i++) {
    blocks.push(
      i === PARAGRAPH_COUNT ? LAST_LINE : `Paragraph ${i} of a long post body, long enough to wrap on a phone screen.`
    );
    if (IMAGE_POSITIONS.has(i)) blocks.push(`![photo ${i}](https://example.com/phone-layout-${i}.png)`);
  }
  return blocks.join('\n\n');
}

/**
 * Puts the body in as one text input, which keeps the setup short: through an EditContext a typed
 * Enter starts no new line either, as an Android keyboard sends line breaks as text.
 */
async function insertPostBody(page: Page, body: string): Promise<void> {
  const content = new PostEditorPage(page).getEditorContentTextarea;
  await content.waitFor({ state: 'visible', timeout: EDITOR_READY_MS });
  await content.click({ force: true });
  await page.keyboard.insertText(body);
}

async function openEditorWithLongBody(page: Page): Promise<PostEditorPage> {
  await serveImages(page);
  await gotoSubmitLoggedIn(page);
  const editor = new PostEditorPage(page);
  await insertPostBody(page, longBodyWithImages());
  await expect(editor.getPreviewContainer).toContainText(LAST_LINE);
  return editor;
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

const scrollSize = (locator: Locator) =>
  locator.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));

/**
 * Drags one finger upwards from the lower part of `element`, as a phone user scrolls down. Raw CDP
 * touch events go through the browser's touch input pipeline, so a nested scroller or
 * `overscroll-behavior: contain` would keep the page still, as on a phone.
 */
async function swipeUp(page: Page, element: Locator, steps = SWIPE_STEPS): Promise<void> {
  const box = await element.boundingBox();
  expect(box, 'the swiped element has a layout box').not.toBeNull();
  if (!box) return;
  const x = box.x + box.width / 2;
  let y = Math.min(box.y + box.height, MOBILE_VIEWPORT.height) - SWIPE_STEP_PX;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let step = 0; step < steps; step++) {
    y -= SWIPE_STEP_PX;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/**
 * Taps a tab where it is on screen: a click would first scroll the page to bring it into view.
 * Waits for the tabs to settle first, as they slide with the site header for TAB_SLIDE_MS.
 */
async function tapTab(page: Page, tab: Locator): Promise<void> {
  const tabTop = () => tab.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  let previous = await tabTop();
  await expect
    .poll(async () => {
      await page.waitForTimeout(TAB_SLIDE_MS);
      const current = await tabTop();
      const settled = current === previous;
      previous = current;
      return settled;
    }, 'the tabs stop sliding with the site header')
    .toBe(true);
  const box = await tab.boundingBox();
  if (!box) throw new Error('the tab has no layout box');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

test.describe('Post creation — phone layout', () => {
  test.use({ viewport: MOBILE_VIEWPORT, hasTouch: true, isMobile: true });

  test('POST-PHONE-01: a swipe on the text area scrolls the page; the editor has no scrolling of its own', async ({
    page
  }) => {
    const editor = await openEditorWithLongBody(page);
    const scroller = editor.getEditorScroller;
    const size = await scrollSize(scroller);
    expect(size.scrollHeight, 'editor text does not scroll inside the editor').toBe(size.clientHeight);
    expect(size.clientHeight, 'the editor grows past the old fixed height').toBeGreaterThan(MOBILE_VIEWPORT.height);

    await page.evaluate(() => window.scrollTo(0, 0));
    await editor.getEditorContent.scrollIntoViewIfNeeded();
    const before = await scrollY(page);
    await swipeUp(page, editor.getEditorContent.locator('.cm-content'));
    await expect.poll(() => scrollY(page)).toBeGreaterThan(before + SWIPE_STEP_PX);
  });

  test('POST-PHONE-02: the toolbar stays in the viewport, below the site header, while the page scrolls', async ({
    page
  }) => {
    const editor = await openEditorWithLongBody(page);
    const editorTop = await editor.getEditorContent.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    await page.evaluate((top) => window.scrollTo(0, top + 1000), editorTop);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(editorTop + 900);

    await expect(editor.getEditorToolbar).toBeInViewport();
    const header = await page.locator('header').first().boundingBox();
    const toolbar = await editor.getEditorToolbar.boundingBox();
    if (!header || !toolbar) throw new Error('header or toolbar has no layout box');
    expect(toolbar.y, 'the toolbar sits below the site header').toBeGreaterThanOrEqual(header.y + header.height - 1);
  });

  test('POST-PHONE-07: the stuck toolbar follows the site header as it hides and returns', async ({ page }) => {
    const editor = await openEditorWithLongBody(page);
    const header = page.locator('header').first();
    const toolbarTop = () => editor.getEditorToolbar.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const headerBottom = () => header.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));

    await page.evaluate(() => window.scrollTo(0, 0));
    // The header compares each scroll event with the last; let it see the top before scrolling down.
    await expect.poll(headerBottom, 'the header shows at the top').toBe(SHOWN_HEADER_PX);
    await page.evaluate((y) => window.scrollTo(0, y), SCROLL_DOWN_PX);
    await expect.poll(headerBottom, 'the header hides on scrolling down').toBe(HIDDEN_HEADER_VISIBLE_PX);
    await expect
      .poll(toolbarTop, 'the toolbar sits under the tabs under the hidden header')
      .toBe(HIDDEN_HEADER_VISIBLE_PX + PHONE_TABS_PX);
    const bandHits = await page.evaluate(
      ({ from, to }) => {
        const hits: string[] = [];
        for (let y = from; y < to; y += 4) {
          const hit = document.elementFromPoint(window.innerWidth / 2, y);
          if (hit?.closest('.cm-content')) hits.push(`editor text at ${y}px`);
        }
        return hits;
      },
      { from: HIDDEN_HEADER_VISIBLE_PX, to: SHOWN_HEADER_PX + PHONE_TABS_PX }
    );
    expect(bandHits, 'no editor text between the hidden header and the toolbar').toEqual([]);

    await page.evaluate((y) => window.scrollBy(0, -y), SCROLL_UP_PX);
    await expect.poll(headerBottom, 'the header returns on scrolling up').toBe(SHOWN_HEADER_PX);
    await expect.poll(toolbarTop, 'the toolbar sits under the tabs under the full header').toBe(SHOWN_HEADER_PX + PHONE_TABS_PX);
  });

  test('POST-PHONE-03: Write and Preview tabs show the form or the preview', async ({ page }) => {
    const editor = await openEditorWithLongBody(page);
    const writeTab = page.getByTestId('editor-phone-tab-write');
    const previewTab = page.getByTestId('editor-phone-tab-preview');
    await expect(writeTab).toHaveAttribute('aria-selected', 'true');
    await expect(editor.getEditorContent).toBeVisible();
    await expect(editor.getPreviewContainer).toBeHidden();
    await expect(editor.getHideShowPreviewButton).toBeHidden();

    await previewTab.click();
    await expect(previewTab).toHaveAttribute('aria-selected', 'true');
    await expect(editor.getPreviewContainer).toBeVisible();
    await expect(editor.getFormContainer).toBeHidden();
    const preview = await scrollSize(page.getByTestId('preview-scroller'));
    expect(preview.scrollHeight, 'the preview does not scroll inside itself').toBe(preview.clientHeight);

    await tapTab(page, writeTab);
    await expect(editor.getEditorContent).toBeVisible();
    await expect(editor.getPreviewContainer).toBeHidden();
  });

  test('POST-PHONE-04: a slow swipe through the preview with images moves the page one way only', async ({
    page
  }) => {
    const editor = await openEditorWithLongBody(page);
    await page.getByTestId('editor-phone-tab-preview').click();
    const images = editor.getPreviewContainer.locator('img[alt^="photo"]');
    await expect(images).toHaveCount(IMAGE_POSITIONS.size);

    const positions: number[] = [];
    for (let swipe = 0; swipe < 4; swipe++) {
      await swipeUp(page, editor.getPreviewContainer, SWIPE_STEPS);
      positions.push(await scrollY(page));
    }
    expect(positions.at(-1), 'the page scrolled').toBeGreaterThan(0);
    positions.forEach((y, index) => {
      if (index > 0) expect(y, `scrollY after swipe ${index + 1}: ${positions.join(', ')}`).toBeGreaterThanOrEqual(positions[index - 1]);
    });
  });

  test('POST-PHONE-09: the tabs stay in the viewport and each tab keeps its own scroll position', async ({
    page
  }) => {
    const editor = await openEditorWithLongBody(page);
    const tabs = page.getByTestId('editor-phone-tabs');
    const writeTab = page.getByTestId('editor-phone-tab-write');
    const previewTab = page.getByTestId('editor-phone-tab-preview');
    const near = (expected: number) => async () => Math.abs((await scrollY(page)) - expected);

    const writeHalfway = await page.evaluate(() => {
      window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) / 2);
      return window.scrollY;
    });
    expect(writeHalfway, 'the long post scrolls').toBeGreaterThan(MOBILE_VIEWPORT.height);
    await expect(tabs, 'the tabs stay on screen in Write').toBeInViewport();
    const tabsBox = await tabs.boundingBox();
    const toolbarBox = await editor.getEditorToolbar.boundingBox();
    if (!tabsBox || !toolbarBox) throw new Error('the tabs or the toolbar have no layout box');
    expect(toolbarBox.y, 'the toolbar sits below the tabs').toBeGreaterThanOrEqual(tabsBox.y + tabsBox.height - 1);

    await tapTab(page, previewTab);
    await expect(editor.getPreviewContainer).toBeVisible();
    const previewTop = () => editor.getPreviewContainer.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const tabsBottom = () => tabs.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
    expect(await scrollY(page), 'Preview opens at its top, above the Write position').toBeLessThan(writeHalfway);
    await expect.poll(async () => (await previewTop()) >= (await tabsBottom()), 'the preview top shows below the tabs').toBe(true);

    const previewPosition = await page.evaluate(() => {
      window.scrollBy(0, 600);
      return window.scrollY;
    });
    await expect(tabs, 'the tabs stay on screen in Preview').toBeInViewport();

    await tapTab(page, writeTab);
    await expect(editor.getEditorContent).toBeVisible();
    await expect.poll(near(writeHalfway), 'Write returns to its position').toBeLessThanOrEqual(SCROLL_RESTORE_TOLERANCE_PX);

    await tapTab(page, previewTab);
    await expect.poll(near(previewPosition), 'Preview returns to its position').toBeLessThanOrEqual(SCROLL_RESTORE_TOLERANCE_PX);
  });

  test('POST-PHONE-10: the Polish tabs read Edycja and Podgląd', async ({ page, context, baseURL }) => {
    await setUiLocale(context, 'pl', baseURL);
    await gotoSubmitLoggedIn(page);
    await expect(page.getByTestId('editor-phone-tab-write')).toHaveText('Edycja');
    await expect(page.getByTestId('editor-phone-tab-preview')).toHaveText('Podgląd');
  });

  test('POST-PHONE-05: the tabs follow the Arabic UI direction', async ({ page, context, baseURL }) => {
    await setUiLocale(context, 'ar', baseURL);
    await gotoSubmitLoggedIn(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const write = await page.getByTestId('editor-phone-tab-write').boundingBox();
    const preview = await page.getByTestId('editor-phone-tab-preview').boundingBox();
    if (!write || !preview) throw new Error('the tabs have no layout box');
    expect(write.x, 'Write, the first tab, is on the right').toBeGreaterThan(preview.x);
    await expect(page.getByTestId('editor-phone-tab-write')).not.toHaveText('Write');
  });
});

test.describe('Post creation — phone in landscape with the keyboard open', () => {
  test.use({ viewport: LANDSCAPE_VIEWPORT, hasTouch: true, isMobile: true });

  test('POST-PHONE-11: the tabs and the toolbar scroll away and leave lines of text and the cursor in view', async ({
    page
  }) => {
    const editor = await openEditorWithLongBody(page);
    const tabs = page.getByTestId('editor-phone-tabs');
    const tabsRoot = tabs.locator('..');
    await expect(tabsRoot, 'the tabs stick while the keyboard is closed').toHaveCSS('position', 'sticky');

    await page.setViewportSize(LANDSCAPE_KEYBOARD_OPEN_VIEWPORT);
    await expect(tabsRoot).toHaveCSS('position', 'static');
    await expect(editor.getEditorToolbar.locator('..')).toHaveCSS('position', 'static');

    await page.evaluate(() => window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) / 2));
    await expect(tabs, 'the tabs scroll away with the page').not.toBeInViewport();
    await expect(editor.getEditorToolbar, 'the toolbar scrolls away with the page').not.toBeInViewport();

    const headerBottom = () =>
      page.locator('header').first().evaluate((el) => Math.max(0, el.getBoundingClientRect().bottom));
    const linesInView = () =>
      editor.getEditorContentTextarea.evaluate((content) =>
        [...content.querySelectorAll('.cm-line')]
          .map((line) => line.getBoundingClientRect())
          .filter((rect) => rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight)
          .map((rect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }))
      );
    // The jump up from the end of the text slides the header back in, over a line picked before it stops.
    await expect.poll(headerBottom, 'the header is back in full').toBe(SHOWN_HEADER_PX);
    await expect
      .poll(async () => {
        const top = await headerBottom();
        return (await linesInView()).filter((line) => line.y > top).length;
      }, 'lines of text show below the site header')
      .toBeGreaterThanOrEqual(MIN_VISIBLE_TEXT_LINES);

    const top = await headerBottom();
    const target = (await linesInView()).find((line) => line.y > top);
    if (!target) throw new Error('no line of text on screen');
    await page.touchscreen.tap(target.x, target.y);
    await expect(editor.getEditorContentTextarea, 'the tap leaves the focus in the editor').toBeFocused();
    await page.keyboard.insertText(TYPED_TEXT);
    const readCursorLine = () =>
      page.evaluate(() => {
        const node = getSelection()?.focusNode;
        const line = (node instanceof Element ? node : node?.parentElement)?.closest('.cm-line');
        const rect = line?.getBoundingClientRect();
        return rect ? { text: line?.textContent ?? '', top: rect.top, bottom: rect.bottom } : null;
      });
    await expect
      .poll(async () => (await readCursorLine())?.text ?? '', 'the text goes in at the cursor')
      .toContain(TYPED_TEXT);
    const cursorLine = await readCursorLine();
    expect(cursorLine?.top ?? -1, 'the cursor line is on screen').toBeGreaterThanOrEqual(0);
    expect(cursorLine?.bottom ?? Infinity, 'the cursor line is above the keyboard').toBeLessThanOrEqual(
      LANDSCAPE_KEYBOARD_OPEN_VIEWPORT.height
    );
    await expect
      .poll(async () => ((await readCursorLine())?.top ?? -1) - (await headerBottom()), 'the cursor line is not under the site header')
      .toBeGreaterThanOrEqual(0);
    await expect
      .poll(async () => {
        const top = await headerBottom();
        return (await linesInView()).filter((line) => line.y > top).length;
      }, 'lines of text still show below the site header while typing')
      .toBeGreaterThanOrEqual(MIN_VISIBLE_TEXT_LINES);

    await page.setViewportSize(LANDSCAPE_VIEWPORT);
    await expect(tabsRoot, 'the tabs stick again once the keyboard closes').toHaveCSS('position', 'sticky');
  });
});

test.describe('Post creation — phone rotated with the keyboard open', () => {
  test.use({ viewport: MOBILE_VIEWPORT, hasTouch: true, isMobile: true });

  test('POST-PHONE-12: after each rotation the cursor line shows, and back in portrait the tabs and toolbar stick above it', async ({
    page
  }) => {
    const editor = await openEditorWithLongBody(page);
    const tabsRoot = page.getByTestId('editor-phone-tabs').locator('..');
    const toolbar = editor.getEditorToolbar;
    await page.setViewportSize(PORTRAIT_KEYBOARD_OPEN_VIEWPORT);
    await placeCursorMidText(page, editor.getEditorContentTextarea, TYPED_TEXT);

    await rotateAndExpectCursorInView(page, LANDSCAPE_KEYBOARD_OPEN_VIEWPORT, toolbar, TYPED_TEXT);
    await expect(tabsRoot, 'the tabs scroll with the page in landscape').toHaveCSS('position', 'static');

    await rotateAndExpectCursorInView(page, PORTRAIT_KEYBOARD_OPEN_VIEWPORT, toolbar, TYPED_TEXT);
    await expect(tabsRoot, 'the tabs stick again in portrait').toHaveCSS('position', 'sticky');
    await expect(toolbar.locator('..'), 'the toolbar sticks again in portrait').toHaveCSS('position', 'sticky');
    await expect(toolbar, 'the toolbar shows above the text').toBeInViewport();

    await rotateAndExpectCursorInView(page, LANDSCAPE_KEYBOARD_OPEN_VIEWPORT, toolbar, TYPED_TEXT);
  });
});

test.describe('Post creation — wide phone in landscape with the keyboard open', () => {
  test.use({ viewport: WIDE_LANDSCAPE_VIEWPORT, hasTouch: true, isMobile: true, userAgent: ANDROID_CHROME_USER_AGENT });

  test('POST-PHONE-13: typing on a line the user sees leaves the page and the cursor in place', async ({ page }) => {
    await gotoSubmitLoggedIn(page);
    const content = new PostEditorPage(page).getEditorContentTextarea;
    await insertPostBody(page, longEditorText());

    await placeEditorUnderKeyboard(content);
    await openModelledKeyboard(page);
    await typeOnVisibleEmptyLines(page, content);
  });
});

/** Records every selection bounds the page reports to an EditContext, in `window.__caretBounds`. */
async function recordEditContextCaretBounds(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const editContext: unknown = Reflect.get(window, 'EditContext');
    if (typeof editContext !== 'function') return;
    const proto = editContext.prototype;
    const original = proto.updateSelectionBounds;
    const reported: { top: number; bottom: number; height: number }[] = [];
    Reflect.set(window, '__caretBounds', reported);
    proto.updateSelectionBounds = function (this: unknown, bounds: DOMRect) {
      reported.push({ top: bounds.top, bottom: bounds.bottom, height: bounds.height });
      return original.call(this, bounds);
    };
  });
}

const lastCaretBounds = (page: Page) =>
  page.evaluate(() => {
    const reported: unknown = Reflect.get(window, '__caretBounds');
    return Array.isArray(reported) ? (reported.at(-1) ?? null) : null;
  });

test.describe('Post creation — phone with an EditContext keyboard', () => {
  test.use({ viewport: MOBILE_VIEWPORT, hasTouch: true, isMobile: true, userAgent: ANDROID_CHROME_USER_AGENT });

  test('POST-PHONE-08: a tap on an empty line reports that line, not the viewport origin, as the caret bounds', async ({
    page
  }) => {
    await recordEditContextCaretBounds(page);
    const editor = await openEditorWithLongBody(page);
    const usesEditContext = await editor.getEditorContentTextarea.evaluate(
      (el) => Reflect.get(el, 'editContext') != null
    );
    expect(usesEditContext, 'CodeMirror takes its input through an EditContext').toBe(true);

    // CodeMirror draws only the lines near the viewport, so the line is found by its place on screen.
    await page.evaluate((y) => window.scrollTo(0, y), EDITOR_SCROLL_PX);
    const target = await editor.getEditorContentTextarea.evaluate((content, band) => {
      const empty = [...content.querySelectorAll('.cm-line')]
        .map((line) => ({ text: line.textContent, rect: line.getBoundingClientRect() }))
        .find(({ text, rect }) => text === '' && rect.top > band.from && rect.bottom < band.to);
      return empty ? { x: empty.rect.left + empty.rect.width / 2, y: empty.rect.top + empty.rect.height / 2 } : null;
    }, TAP_BAND);
    if (!target) throw new Error('no empty line in the middle of the screen');
    await page.touchscreen.tap(target.x, target.y);

    const cursorLine = () =>
      page.evaluate(() => {
        const node = getSelection()?.focusNode;
        const line = (node instanceof Element ? node : node?.parentElement)?.closest('.cm-line');
        if (!line) return null;
        const rect = line.getBoundingClientRect();
        return { text: line.textContent, top: rect.top, bottom: rect.bottom };
      });
    await expect.poll(async () => (await cursorLine())?.text, 'the cursor is on an empty line').toBe('');
    const line = await cursorLine();
    if (!line) throw new Error('the cursor is on no line');
    await expect
      .poll(async () => Math.abs(((await lastCaretBounds(page))?.top ?? 0) - line.top), 'the caret bounds start on the tapped line')
      .toBeLessThanOrEqual(CARET_TOLERANCE_PX);
    const bounds = await lastCaretBounds(page);
    expect(bounds?.height, 'the caret bounds have a height').toBeGreaterThan(0);
    expect(bounds?.bottom ?? 0, 'the caret bounds end on the tapped line').toBeLessThanOrEqual(line.bottom + CARET_TOLERANCE_PX);
  });
});

test.describe('Post creation — desktop layout is unchanged', () => {
  test.use({ viewport: DESKTOP_VIEWPORT });

  test('POST-PHONE-06: fixed-height editor beside the preview, no tabs', async ({ page }) => {
    const editor = await openEditorWithLongBody(page);
    await expect(page.getByTestId('editor-phone-tabs')).toBeHidden();
    await expect(editor.getPreviewContainer).toBeVisible();

    const editorBox = await editor.getEditorContent.boundingBox();
    const previewBox = await editor.getPreviewContainer.boundingBox();
    if (!editorBox || !previewBox) throw new Error('editor or preview has no layout box');
    expect(Math.round(editorBox.height)).toBe(DESKTOP_EDITOR_HEIGHT_PX);
    expect(previewBox.x, 'the preview is beside the form').toBeGreaterThan(editorBox.x + editorBox.width);

    const size = await scrollSize(editor.getEditorScroller);
    expect(size.scrollHeight, 'the long text scrolls inside the editor').toBeGreaterThan(size.clientHeight);
  });
});
