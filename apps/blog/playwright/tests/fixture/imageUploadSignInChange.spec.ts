import type { BrowserContext, Page } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { DEFAULT_USER, seedRememberedAccounts } from '../support/fixture-auth/seeder';
import { installImageUploadStub, TINY_PNG } from '../support/fixture-auth/image-upload-stub';
import { expectLoggedInHydrated } from '../support/loggedInHeader';
import { HomePage } from '../support/pages/homePage';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { ProfileUserMenu } from '../support/pages/profileUserMenu';
import { SettingsPage } from '../support/pages/settingsPage';
import { SUBMIT_PATH } from '../support/postCreationContext';
import type { User } from '@smart-signer/types/common';

/**
 * An image chosen in the editor or the profile settings, and still being read when the user switches
 * account, is neither signed nor uploaded, and the message says the sign-in changed: the user is
 * signed in. It says so too after a sign-out and a new sign-in to the same account. After a sign-out
 * alone it says the user is signed out.
 *
 * Fixtures: `imageUploadSignInChange`, replay-only: `accountSwitchSafety` with both accounts' follow
 * and mute lists added from other recordings (see its _index.json).
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- imageUploadSignInChange
 */

const CURRENT: User = { ...DEFAULT_USER, authenticateOnBackend: true };
const OTHER: User = { ...CURRENT, username: 'gtg' };
const IMAGE = { name: 'tiny.png', mimeType: 'image/png', buffer: TINY_PNG };
const SIGNED_OUT = 'You are signed out. Sign in and try again.';
const SIGN_IN_CHANGED = 'Your sign-in changed before this was done. Try again.';
const VIEWS = [
  { locale: 'en', viewport: { width: 1280, height: 900 }, message: SIGN_IN_CHANGED },
  {
    locale: 'pl',
    viewport: { width: 390, height: 844 },
    message: 'Twoje logowanie zmieniło się, zanim to wykonano. Spróbuj ponownie.'
  }
];
const PLACES = [
  {
    name: 'the editor',
    path: SUBMIT_PATH,
    imageInput: (page: Page) => new PostEditorPage(page).getImageFileInput
  },
  {
    name: 'the profile settings',
    path: `/@${CURRENT.username}/settings`,
    imageInput: (page: Page) => new SettingsPage(page).profileImageFileInput
  }
];
type Place = (typeof PLACES)[number];

test.use({
  fixtureTestName: 'imageUploadSignInChange',
  authenticatedUser: { authenticateOnBackend: true }
});

test.skip(isRecordMode, 'replay-only fixtures, copied from other recordings');

/** Chooses an image in `place`, held while it is decoded; returns what lets it go on */
async function chooseHeldImage(page: Page, place: Place): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    const released = new Promise((resolve) => Reflect.set(window, '__releaseImage', resolve));
    Reflect.set(window, 'createImageBitmap', async (image: Blob) => {
      Reflect.set(window, '__imageHeld', true);
      await released;
      return decode(image);
    });
  });
  await place.imageInput(page).setInputFiles(IMAGE);
  await page.waitForFunction(() => Reflect.get(window, '__imageHeld') === true);
  return () => page.evaluate(() => Reflect.get(window, '__releaseImage')());
}

const storedUsername = (page: Page): Promise<string> =>
  page.evaluate(() => JSON.parse(window.localStorage.getItem('user') || '{}').username);

async function openUserMenu(page: Page): Promise<ProfileUserMenu> {
  await new HomePage(page).profileAvatarButton.click();
  const menu = new ProfileUserMenu(page);
  await menu.validateUserProfileManuIsOpen();
  return menu;
}

async function switchAccount(page: Page): Promise<void> {
  await (await openUserMenu(page)).accountSwitcherItems.click();
  await expect.poll(() => storedUsername(page)).toBe(OTHER.username);
}

async function signOut(page: Page): Promise<void> {
  const loggedOut = page.waitForResponse('**/api/auth/logout');
  await (await openUserMenu(page)).logoutLink.click();
  await loggedOut;
  await expect.poll(() => storedUsername(page)).toBe('');
}

/** Stores the signed-in user, as a sign-in does */
async function storeSignedIn(page: Page, user: User): Promise<void> {
  await page.evaluate((json) => window.localStorage.setItem('user', json), JSON.stringify(user));
}

async function openWithTwoAccounts(page: Page, context: BrowserContext, path: string): Promise<void> {
  await seedRememberedAccounts(context, [CURRENT, OTHER]);
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expectLoggedInHydrated(page);
}

for (const place of PLACES) {
  test.describe(`An image chosen in ${place.name}`, () => {
    for (const { locale, viewport, message } of VIEWS) {
      test(`IMAGE-SIGN-IN-CHANGE-01 [${locale} ${viewport.width}x${viewport.height}]: an account switch says the sign-in changed`, async ({
        page,
        context,
        baseURL
      }) => {
        await page.setViewportSize(viewport);
        await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL ?? '' }]);
        const uploads = await installImageUploadStub(page);
        await openWithTwoAccounts(page, context, place.path);
        const releaseImage = await chooseHeldImage(page, place);

        await switchAccount(page);
        await releaseImage();

        const shown = page.getByTestId('sign-in-changed-message');
        await expect(shown).toHaveText(message);
        await expect(shown).toBeInViewport({ ratio: 1 });
        expect(await shown.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
        await expect(page.getByTestId('signed-out-message')).toHaveCount(0);
        expect(uploads.count()).toBe(0);
      });
    }

    test('IMAGE-SIGN-IN-CHANGE-02: a sign-out says the user is signed out', async ({ page, context }) => {
      const uploads = await installImageUploadStub(page);
      await openWithTwoAccounts(page, context, place.path);
      const releaseImage = await chooseHeldImage(page, place);

      await signOut(page);
      await releaseImage();

      await expect(page.getByTestId('signed-out-message')).toHaveText(SIGNED_OUT);
      await expect(page.getByTestId('sign-in-changed-message')).toHaveCount(0);
      expect(uploads.count()).toBe(0);
    });

    test('IMAGE-SIGN-IN-CHANGE-03: a sign-out and a new sign-in to the same account say the sign-in changed', async ({
      page,
      context
    }) => {
      const uploads = await installImageUploadStub(page);
      await openWithTwoAccounts(page, context, place.path);
      const releaseImage = await chooseHeldImage(page, place);

      await signOut(page);
      await storeSignedIn(page, CURRENT);
      await releaseImage();

      await expect(page.getByTestId('sign-in-changed-message')).toHaveText(SIGN_IN_CHANGED);
      await expect(page.getByTestId('signed-out-message')).toHaveCount(0);
      expect(uploads.count()).toBe(0);
    });
  });
}
