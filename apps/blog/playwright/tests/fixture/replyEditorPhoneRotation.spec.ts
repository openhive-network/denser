import { test, expect } from '../support/fixture-proxy-test';
import { gotoPostLoggedIn, openReplyEditor, postReplyTrigger, waitForEditorMounted } from '../support/commentingContext';
import { MOBILE_VIEWPORT } from '../support/layoutShift';
import {
  LANDSCAPE_KEYBOARD_OPEN_VIEWPORT,
  PORTRAIT_KEYBOARD_OPEN_VIEWPORT,
  longEditorText,
  placeCursorMidText,
  rotateAndExpectCursorInView
} from '../support/editorRotation';

/**
 * Reply editor on a phone rotated with the on-screen keyboard open: after each rotation the
 * cursor line shows between the site header and the keyboard, and back in portrait the toolbar
 * sticks above the text again. Re-uses the `commenting` fixture set; nothing is broadcast.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- replyEditorPhoneRotation.spec
 */

test.use({
  fixtureTestName: 'commenting',
  authenticatedUser: {},
  viewport: MOBILE_VIEWPORT,
  hasTouch: true,
  isMobile: true
});

const TYPED_TEXT = 'typed before rotating';

test('REPLY-PHONE-01: after each rotation the cursor line shows, and back in portrait the toolbar sticks above it', async ({
  page
}) => {
  await gotoPostLoggedIn(page);
  const replyEditor = page.getByTestId('reply-editor');
  await openReplyEditor(postReplyTrigger(page), replyEditor);
  const content = await waitForEditorMounted(replyEditor);
  await content.click({ force: true });
  await page.keyboard.insertText(longEditorText());
  const toolbar = replyEditor.getByTestId('editor-toolbar');

  await page.setViewportSize(PORTRAIT_KEYBOARD_OPEN_VIEWPORT);
  await placeCursorMidText(page, content, TYPED_TEXT);

  await rotateAndExpectCursorInView(page, LANDSCAPE_KEYBOARD_OPEN_VIEWPORT, toolbar, TYPED_TEXT);

  await rotateAndExpectCursorInView(page, PORTRAIT_KEYBOARD_OPEN_VIEWPORT, toolbar, TYPED_TEXT);
  await expect(toolbar.locator('..'), 'the toolbar sticks again in portrait').toHaveCSS('position', 'sticky');
  await expect(toolbar, 'the toolbar shows above the text').toBeInViewport();

  await rotateAndExpectCursorInView(page, LANDSCAPE_KEYBOARD_OPEN_VIEWPORT, toolbar, TYPED_TEXT);
});
