import type { BrowserContext, Page } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import { HomePage } from '../support/pages/homePage';
import type { LoginForm } from '../support/pages/loginForm';
import { ProfileUserMenu } from '../support/pages/profileUserMenu';
import { clickUntilOpen } from '../support/uiPrimitives';
import { recordAvatarNames, recordedAvatarNames } from '../support/avatarNames';
import {
  ACCOUNT,
  answerKeyReferences,
  fillSignInForm,
  giveKeyRole,
  keepSessionAcrossNavigation,
  openAddAccountDialog,
  openThisDevice,
  PAGE_WITH_HEADER,
  SIGN_IN_TIMEOUT_MS
} from '../support/safeStorageContext';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';

// The safe-storage worker's lock probe interval (packages/common-hiveio-packages/src/hb-auth/safe-storage-lock.ts)
const SAFE_STORAGE_LOCK_POLL_MS = 5_000;

/**
 * The Blog's safe-storage sign-in shows the idle time the session locks after, the deployment's
 * (15 min, `APP_SESSION_TIME` unset) until the user picks another, and offers 5 min, 15 min, 1 h
 * and 8 h, nothing above the operator maximum (8 h, `APP_SESSION_TIME_MAX` unset). A pick is stored
 * when the sign-in submits: the hb-auth worker the session unlocks in is one started with it, named
 * in its URL, and the settings page's "This device" section shows it. The account menu's lock line
 * tells only "Locks after N idle" or "Keys locked", once the worker answers, a placeholder of its
 * height before, so it moves none of the items below; the full explanation is in its tooltip, opened
 * by hover, keyboard focus or a click. The lock itself, after that idle time, is beekeeper's
 * (hb-auth); which worker, with which timeout, every app's pages use is covered by
 * packages/common-hiveio-packages/src/hb-auth/hbauth-service.test.ts, the resolution of the idle
 * time by packages/ui/lib/session-time.test.ts.
 *
 * Fixtures: reuses `accountSwitchLogout` (read-only on replay), whose add-account dialog stores
 * ACCOUNT in safe storage, as safeStorageDirectAuthority.spec.ts.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- safeStorageIdleLock
 */

test.skip(isRecordMode, 'replay-only: shares the accountSwitchLogout recording');
test.use({ fixtureTestName: 'accountSwitchLogout', authenticatedUser: { authenticateOnBackend: true } });

const WORKER_SCRIPT = /\/auth\/releasable-worker\.js\?/;

/** The URLs of the hb-auth worker scripts the context's pages load */
async function recordWorkerUrls(context: BrowserContext): Promise<string[]> {
  const urls: string[] = [];
  await context.route(WORKER_SCRIPT, (route) => {
    urls.push(route.request().url());
    return route.continue();
  });
  return urls;
}

/** Signs ACCOUNT in to safe storage with its posting key from the add-account dialog, with 1 h picked as the idle time for `pickOneHour` */
async function signInToSafeStorage(page: Page, pickOneHour = false): Promise<void> {
  // Safe storage signs its registration with a key that is not the account's: verify_authority is stubbed
  await installBroadcastInterceptor(page);
  await answerKeyReferences(page);
  await giveKeyRole(page, () => 'posting');
  await page.goto(PAGE_WITH_HEADER);
  const loginForm = await openAddAccountDialog(page);
  await fillSignInForm(loginForm);
  if (pickOneHour) {
    await pickSessionTime(page, loginForm, 3600);
    await expectCaption(loginForm, 'Locks after 1 h idle');
  }
  await loginForm.saveSignInButton.click();
  await loginForm.dismissBiometricPromptIfPresent();
  await expect(loginForm.loginDialog).toHaveCount(0, { timeout: SIGN_IN_TIMEOUT_MS });
}

/** Reloads the page with the safe-storage session kept and another idle time chosen: the page starts a worker for it, with every key locked */
async function reloadLocked(page: Page): Promise<void> {
  await keepSessionAcrossNavigation(page);
  await page.evaluate(() =>
    window.localStorage.setItem(
      'safe-storage-session-time',
      JSON.stringify({ value: 3600, expiresAt: null, createdAt: Date.now() })
    )
  );
  await page.reload();
}

/** The idle time the open sign-in form shows, waiting for the signing stack it loads first */
async function expectCaption(loginForm: LoginForm, text: string): Promise<void> {
  await expect(loginForm.loginDialog.getByTestId('session-time-caption')).toContainText(text, {
    timeout: SIGN_IN_TIMEOUT_MS
  });
}

async function pickSessionTime(page: Page, loginForm: LoginForm, seconds: number): Promise<void> {
  await loginForm.loginDialog.getByTestId('session-time-select').click();
  await page.getByTestId(`session-time-option-${seconds}`).click();
}

test.describe('Safe-storage idle lock', () => {
  test('BLOG-SAFE-STORAGE-IDLE-LOCK-01 — the sign-in shows the deployment idle time and offers nothing above the maximum', async ({
    page
  }) => {
    await page.goto(PAGE_WITH_HEADER);

    const loginForm = await openAddAccountDialog(page);
    // Two sentences: the idle time ends with its own full stop
    await expectCaption(loginForm, 'Locks after 15 min idle. Each signature restarts the timer.');
    await loginForm.loginDialog.getByTestId('session-time-select').click();

    await expect(page.getByRole('option')).toHaveText(['5 min', '15 min', '1 h', '8 h']);
  });

  test('BLOG-SAFE-STORAGE-IDLE-LOCK-02 — a sign-in with 1 h picked unlocks a worker locking after 1 h, shown on the settings page', async ({
    page,
    context
  }) => {
    const workerUrls = await recordWorkerUrls(context);
    await signInToSafeStorage(page, true);

    expect(workerUrls.at(-1)).toContain('idle=3600');
    const section = await openThisDevice(page);
    const note = section.getByTestId('session-time-note');
    await expect(note).toContainText('Locks after 1 h idle', { timeout: SIGN_IN_TIMEOUT_MS });
    // The explanation the menu keeps in its lock line's tooltip
    await expect(note).toContainText(enSmartSigner.session_time.activity_unchecked, { timeout: SIGN_IN_TIMEOUT_MS });
    await expect(section.getByTestId('passkey-unlock-turn-on')).toHaveText(enSmartSigner.passkey_unlock.turn_on_label, {
      timeout: SIGN_IN_TIMEOUT_MS
    });
  });

  test('BLOG-SAFE-STORAGE-IDLE-LOCK-03 — after a reload the account menu lock line tells only the keys locked, moving no item', async ({
    page
  }) => {
    await signInToSafeStorage(page);
    await reloadLocked(page);
    const profileMenu = new ProfileUserMenu(page);
    const menu = profileMenu.profileMenuContent;
    await clickUntilOpen(new HomePage(page).profileAvatarButton, menu);
    // The menu's opening animation scales it; one cancelled by another rejects its `finished`
    await menu.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map(({ finished }) => finished.catch(() => undefined)))
    );
    const lockLine = menu.getByTestId('safe-storage-lock-line');
    const samples: { text: string; lines: number; profile: unknown; notifications: unknown }[] = [];
    const sample = async () =>
      samples.push({
        text: await menu.innerText(),
        lines: await menu.getByTestId(/^safe-storage-lock-line(-pending)?$/).count(),
        profile: await profileMenu.profileLink.boundingBox(),
        notifications: await profileMenu.notificationsLink.boundingBox()
      });
    await expect(async () => {
      await sample();
      await expect(lockLine).toHaveText(enSmartSigner.session_time.locked, { timeout: 100 });
    }).toPass({ intervals: [100], timeout: SIGN_IN_TIMEOUT_MS });
    // Once more with the line shown
    await sample();

    expect(samples.filter(({ lines }) => lines !== 1), 'the lock line or its placeholder is missing').toEqual([]);
    expect(samples.filter(({ text }) => /idle|restarts the timer|session_time\.|navigation\./.test(text))).toEqual([]);
    expect(new Set(samples.map(({ profile }) => JSON.stringify(profile))).size, 'Profile moved').toBe(1);
    expect(new Set(samples.map(({ notifications }) => JSON.stringify(notifications))).size, 'Notifications moved').toBe(1);
    await expect(menu.getByTestId(/^passkey-unlock-turn-(on|off)$/)).toHaveCount(0);

    await lockLine.hover();
    const tooltip = page.getByTestId('safe-storage-lock-line-tooltip');
    await expect(tooltip).toContainText(enSmartSigner.session_time.locked_note);
    await expect(tooltip).toContainText('Locks after 1 h idle.');
  });

  test('BLOG-SAFE-STORAGE-IDLE-LOCK-06 — after a reload the avatar names the stored key without the menu opened', async ({
    page
  }) => {
    await signInToSafeStorage(page);
    const avatar = new HomePage(page).profileAvatarButton;
    // The page signed in, so it read safe storage's keys: this device records them
    await expect(avatar).toHaveAccessibleName(`${ACCOUNT} account menu, posting key`, { timeout: SIGN_IN_TIMEOUT_MS });
    await recordAvatarNames(page);
    await reloadLocked(page);

    // No page holds a worker that could hold the key unlocked: locked, told with no worker started
    await expect(avatar).toHaveAccessibleName(`${ACCOUNT} account menu, posting key locked`, {
      timeout: SIGN_IN_TIMEOUT_MS
    });
    await expect(new ProfileUserMenu(page).profileMenuContent).toHaveCount(0);
    const names = await recordedAvatarNames(page);
    expect(names.filter((name) => !name.startsWith(`${ACCOUNT} account menu`) || /active/.test(name))).toEqual([]);
  });

  test('BLOG-SAFE-STORAGE-IDLE-LOCK-07 — a page that started no worker tells the key locked only once no tab holds it unlocked', async ({
    page,
    context
  }) => {
    await signInToSafeStorage(page);
    await expect(new HomePage(page).profileAvatarButton).toHaveAccessibleName(`${ACCOUNT} account menu, posting key`, {
      timeout: SIGN_IN_TIMEOUT_MS
    });
    const user = await page.evaluate(() => window.localStorage.getItem('user'));
    const otherTab = await context.newPage();
    await otherTab.addInitScript((kept) => {
      if (kept) window.localStorage.setItem('user', kept);
    }, user);
    await recordAvatarNames(otherTab);
    await otherTab.goto(PAGE_WITH_HEADER);
    const otherAvatar = new HomePage(otherTab).profileAvatarButton;

    // The signed-in tab's worker holds the key unlocked, as its answer recorded
    await expect(otherAvatar).toHaveAccessibleName(`${ACCOUNT} account menu, posting key`, { timeout: SIGN_IN_TIMEOUT_MS });
    await otherTab.waitForTimeout(SAFE_STORAGE_LOCK_POLL_MS);
    expect((await recordedAvatarNames(otherTab)).filter((name) => name.endsWith('locked'))).toEqual([]);

    await page.close();
    await expect(otherAvatar).toHaveAccessibleName(`${ACCOUNT} account menu, posting key locked`, {
      timeout: SIGN_IN_TIMEOUT_MS
    });
    await expect(new ProfileUserMenu(otherTab).profileMenuContent).toHaveCount(0);
  });

  test('BLOG-SAFE-STORAGE-IDLE-LOCK-04 — unlocked, the account menu lock line tells only the idle time, explained in its tooltip', async ({
    page
  }) => {
    await signInToSafeStorage(page);
    const menu = new ProfileUserMenu(page).profileMenuContent;
    await clickUntilOpen(new HomePage(page).profileAvatarButton, menu);
    await expect(menu.getByTestId('login-authority-chip')).toBeVisible();

    const lockLine = menu.getByTestId('safe-storage-lock-line');
    await expect(lockLine).toHaveText('Locks after 15 min idle', { timeout: SIGN_IN_TIMEOUT_MS });
    await expect(menu).not.toContainText(/restarts the timer|sign without asking/);
    await expect(menu.getByTestId('session-time-note')).toHaveCount(0);
    await expect(menu.getByTestId(/^passkey-unlock-turn-(on|off)$/)).toHaveCount(0);
    await expect(menu.getByTestId('active-check-setting')).toHaveCount(0);
    await expect(menu.getByTestId('login-key-action')).toHaveCount(0);

    // The first item: the arrow key focuses it, which opens the tooltip
    const tooltip = page.getByTestId('safe-storage-lock-line-tooltip');
    await page.keyboard.press('ArrowDown');
    await expect(lockLine).toBeFocused();
    await expect(tooltip).toContainText('Locks after 15 min idle.');
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await expect(menu).toBeVisible();

    // A click, as a tap on a phone, opens it too and keeps the menu open
    await lockLine.click();
    await expect(tooltip).toContainText('Locks after 15 min idle.');
    await expect(menu).toBeVisible();
  });

  test('BLOG-SAFE-STORAGE-IDLE-LOCK-05 — locked, the settings page tells the keys locked and the idle time', async ({ page }) => {
    await signInToSafeStorage(page);
    await reloadLocked(page);
    const section = await openThisDevice(page);

    await expect(section.getByTestId('safe-storage-locked-note')).toHaveText(enSmartSigner.session_time.locked_note, {
      timeout: SIGN_IN_TIMEOUT_MS
    });
    await expect(section.getByTestId('session-time-note')).toContainText('Locks after 1 h idle');
    // Read only from an unlocked wallet, as the menu did
    await expect(section.getByTestId('active-check-setting')).toHaveCount(0);
  });
});
