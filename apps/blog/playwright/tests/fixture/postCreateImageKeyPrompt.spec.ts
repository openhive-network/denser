import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { FIXTURE_POSTING_WIF } from '../support/fixture-auth/constants';
import { installImageUploadStub, TINY_PNG } from '../support/fixture-auth/image-upload-stub';
import { LoginForm } from '../support/pages/loginForm';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { POST_AUTHOR, gotoSubmitLoggedIn } from '../support/postCreationContext';

/**
 * The editor's image upload signs with the signer the page keeps for the signed-in user. Without a
 * key remembered, each upload asks for the key: the key typed into one prompt serves only that
 * prompt, not the next upload.
 *
 * Fixtures: reuses `postCreateImage` (read-only on replay), as postCreateWithImage.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- postCreateImageKeyPrompt
 */

test.use({ fixtureTestName: 'postCreateImage', authenticatedUser: {} });

const PROMPT_TIMEOUT_MS = 15_000;

async function uploadImage(editor: PostEditorPage): Promise<void> {
  await editor.getImageFileInput.setInputFiles({ name: 'tiny.png', mimeType: 'image/png', buffer: TINY_PNG });
}

/** Types the posting key into the open prompt, not remembering it */
async function answerKeyPrompt(loginForm: LoginForm): Promise<void> {
  await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: PROMPT_TIMEOUT_MS });
  await loginForm.passwordToUnlockKeyInput.fill(FIXTURE_POSTING_WIF);
  await loginForm.passwordToUnlockKeySubmitButton.click();
  await expect(loginForm.enterYourPasswordForm).toHaveCount(0, { timeout: PROMPT_TIMEOUT_MS });
}

/** Forgets the posting key the seeder saved, until the next navigation */
async function forgetSeededKey(page: Page): Promise<void> {
  await page.evaluate((key) => window.localStorage.removeItem(key), `wif.${POST_AUTHOR}@posting`);
}

test.describe('Image upload with a key not remembered', () => {
  test('POST-IMAGE-KEY-PROMPT-01 — each upload asks for the key, the second one too', async ({ page }) => {
    const uploads = await installImageUploadStub(page);
    await gotoSubmitLoggedIn(page);
    const editor = new PostEditorPage(page);
    await editor.validateDefaultPostEditorIsLoaded();
    await forgetSeededKey(page);
    const loginForm = new LoginForm(page);

    await uploadImage(editor);
    await answerKeyPrompt(loginForm);
    await expect.poll(() => uploads.count(), { timeout: PROMPT_TIMEOUT_MS }).toBe(1);

    await uploadImage(editor);
    await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: PROMPT_TIMEOUT_MS });
    expect(uploads.count(), 'nothing is signed before the key is typed again').toBe(1);
    await answerKeyPrompt(loginForm);
    await expect.poll(() => uploads.count(), { timeout: PROMPT_TIMEOUT_MS }).toBe(2);
  });
});
