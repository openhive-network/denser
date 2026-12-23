import { test } from '../support/fixture-proxy-test';
import { gotoPostLoggedIn, openReplyEditor, postReplyTrigger, waitForEditorMounted } from '../support/commentingContext';
import { longEditorText } from '../support/editorRotation';
import {
  ANDROID_CHROME_USER_AGENT,
  WIDE_LANDSCAPE_VIEWPORT,
  openModelledKeyboard,
  placeEditorUnderKeyboard,
  typeOnVisibleEmptyLines
} from '../support/editorPannedKeyboard';

/**
 * Reply editor on a phone in landscape, wide enough for the fixed-height editor, with the
 * on-screen keyboard open and the visual viewport panned down the layout viewport: typing on a
 * line the user sees moves neither the page nor the editor. Re-uses the `commenting` fixture set;
 * nothing is broadcast.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- replyEditorPhoneLandscape.spec
 */

test.use({
  fixtureTestName: 'commenting',
  authenticatedUser: {},
  viewport: WIDE_LANDSCAPE_VIEWPORT,
  hasTouch: true,
  isMobile: true,
  userAgent: ANDROID_CHROME_USER_AGENT
});

test('REPLY-PHONE-02: typing on a line the user sees leaves the page and the cursor in place', async ({ page }) => {
  await gotoPostLoggedIn(page);
  const replyEditor = page.getByTestId('reply-editor');
  await openReplyEditor(postReplyTrigger(page), replyEditor);
  const content = await waitForEditorMounted(replyEditor);
  await content.click({ force: true });
  await page.keyboard.insertText(longEditorText());

  await placeEditorUnderKeyboard(content);
  await openModelledKeyboard(page);
  await typeOnVisibleEmptyLines(page, content);
});
