import type { Locator, Page } from '@playwright/test';
import { rejectBroadcasts } from '../support/rejectBroadcasts';
import { test, expect } from '../support/fixture-proxy-test';
import { HomePage } from '../support/pages/homePage';
import { VOTER, gotoTrendingLoggedIn } from '../support/postVotingContext';
import { toastRegion } from '../support/toasts';
import enSmartSigner from '@smart-signer/locales/en/smart-signer.json';
import plSmartSigner from '@smart-signer/locales/pl/smart-signer.json';

/**
 * A vote the node answers with an error: a well-known refusal (lack of RC) toasts on the normal timing,
 * one of unknown reason may still apply, so its toast stays until closed, and its transaction id can be
 * copied from the keyboard. Reuses VOTE-01's recording (`postVoting`); the broadcast is answered with
 * the error instead of the canned success.
 */

/** hived's rejection of a transaction its payer lacks the RC for, trimmed of its stack. */
const NOT_ENOUGH_RC_ERROR = {
  code: -32003,
  message: `payer has not enough RC mana for transaction: {"tx_info":{"usage":{"rc":"2133680829"},"payer":"${VOTER}"},"rc_current":"1000"}`,
  data: { code: 4100000, name: 'not_enough_rc_exception', message: 'payer has not enough RC mana for transaction' }
};

/** A node error no message of the app names */
const UNKNOWN_ERROR = {
  code: -32003,
  message: 'Assert Exception:false: an assertion no known reason matches',
  data: { code: 10, name: 'assert_exception', message: 'Assert Exception' }
};

/** A node answer wax could not parse: its message is wax's own English stack text */
const WASM_RUNTIME_ERROR = {
  code: -32003,
  message: 'Non-typed Error during Wasm call: std::runtime_error: Unexpected token in the node answer',
  data: { code: 0, name: 'std_exception', message: 'std::runtime_error' }
};
/** What of the node's answer must not show until the user expands it */
const RAW_ERROR_TEXT = /WaxError|Wasm|runtime_error/;

const UNKNOWN_REASONS = [
  { locale: 'en', reason: enSmartSigner.broadcast_error.node_refused_unknown, errorToast: enSmartSigner.error_toast },
  { locale: 'pl', reason: plSmartSigner.broadcast_error.node_refused_unknown, errorToast: plSmartSigner.error_toast }
];

/** Longer than the 5 s after which Radix closes a toast with no `duration` of its own */
const PAST_DEFAULT_TOAST_DURATION_MS = 6_000;
/** How long a toast on the default timing may take to close: its 5 s and the exit animation */
const DEFAULT_TOAST_CLOSE_TIMEOUT_MS = 10_000;
/** More Tab presses than the toast has controls before the copy button */
const MAX_TABS_TO_COPY = 8;

test.use({ fixtureTestName: 'postVoting', authenticatedUser: {} });

/**
 * Records the texts of Radix's toast announcer: a `role=status` span it fills a frame after the toast
 * mounts and removes a second later, so it is caught as it changes rather than looked up.
 */
const recordToastAnnouncements = (page: Page) =>
  page.addInitScript(() => {
    const announced: string[] = [];
    Object.assign(window, { toastAnnouncements: announced });
    new MutationObserver(() => {
      document.querySelectorAll('[role="status"][aria-live]').forEach((status) => {
        const text = status.textContent ?? '';
        if (text && !announced.includes(text)) announced.push(text);
      });
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });

const toastAnnouncements = (page: Page) =>
  page.evaluate((): string[] => Reflect.get(window, 'toastAnnouncements') ?? []);

const voteRefusedWith = async (page: Page, error: unknown): Promise<Locator> => {
  const broadcasts = await rejectBroadcasts(page, error);
  await gotoTrendingLoggedIn(page);
  await new HomePage(page).getFirstPostUpvoteButton.click();
  const message = toastRegion(page).getByTestId('broadcast-failed-message');
  await expect(message).toBeVisible();
  expect(broadcasts.count).toBe(1);
  // Hovering the toast pauses Radix's timer
  await page.mouse.move(0, 0);
  return message;
};

test.describe('Vote whose broadcast the node refuses', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('VOTE-REFUSED-01 — a refusal for lack of RC shows the RC message, which closes on its own', async ({
    page
  }) => {
    const message = await voteRefusedWith(page, NOT_ENOUGH_RC_ERROR);

    await expect(message.getByTestId('not-enough-rc-message')).toBeVisible();
    await expect(message).toBeHidden({ timeout: DEFAULT_TOAST_CLOSE_TIMEOUT_MS });
  });

  test('VOTE-REFUSED-02 — an error of unknown reason stays until closed; Tab and Enter copy its transaction id', async ({
    page
  }) => {
    const message = await voteRefusedWith(page, UNKNOWN_ERROR);

    await page.waitForTimeout(PAST_DEFAULT_TOAST_DURATION_MS);
    await expect(message).toBeVisible();

    const transactionId = await message.getByTestId('transaction-not-confirmed-id').textContent();
    expect(transactionId).toMatch(/^[0-9a-f]{40}$/);
    const copy = message.getByRole('button', { name: enSmartSigner.request_error.copy_transaction_id });
    // F8 focuses the toast region, as Radix's hotkey; Tab then walks its controls
    await page.keyboard.press('F8');
    for (let tabs = 0; tabs < MAX_TABS_TO_COPY; tabs++) {
      await page.keyboard.press('Tab');
      if (await copy.evaluate((button) => button === document.activeElement)) break;
    }
    await expect(copy).toBeFocused();
    await page.keyboard.press('Enter');

    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(transactionId);
  });
});

for (const { locale, reason, errorToast } of UNKNOWN_REASONS) {
  test(`VOTE-REFUSED-03-${locale} — an error of unknown reason reads as a generic refusal, the node's answer only on expanding`, async ({
    page,
    baseURL
  }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL ?? '' }]);
    await recordToastAnnouncements(page);
    const message = await voteRefusedWith(page, WASM_RUNTIME_ERROR);
    const failureReason = message.getByTestId('broadcast-failed-reason');

    await expect(failureReason.getByTestId('error-toast-title')).toHaveText(reason);
    // innerText leaves out what is not rendered, as the user sees it
    expect(await message.innerText()).not.toMatch(RAW_ERROR_TEXT);
    expect(await failureReason.ariaSnapshot()).not.toMatch(RAW_ERROR_TEXT);
    await expect.poll(() => toastAnnouncements(page)).toContainEqual(expect.stringContaining(reason));
    for (const announcement of await toastAnnouncements(page)) expect(announcement).not.toMatch(RAW_ERROR_TEXT);

    const expand = failureReason.getByRole('button', { name: errorToast.show_details });
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expect(failureReason.getByRole('button', { name: errorToast.copy_details })).toBeVisible();
    await expand.click();

    await expect(failureReason.getByRole('button', { name: errorToast.hide_details })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    await expect(failureReason.getByTestId('error-toast-content-message')).toBeVisible();
    await expect(failureReason.getByTestId('error-toast-content-message')).toContainText('Non-typed Error during Wasm call');
    expect(await failureReason.ariaSnapshot()).toContain('Non-typed Error during Wasm call');
  });
}
