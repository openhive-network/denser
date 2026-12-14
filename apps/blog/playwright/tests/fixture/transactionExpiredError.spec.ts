import { test, expect } from '../support/fixture-proxy-test';
import { ProfilePage } from '../support/pages/profilePage';
import { gotoProfileLoggedIn } from '../support/followMuteContext';
import { rejectBroadcasts } from '../support/rejectBroadcasts';
import enSmartSigner from '@smart-signer/locales/en/smart-signer.json';
import plSmartSigner from '@smart-signer/locales/pl/smart-signer.json';

/**
 * A broadcast the node answers with `transaction_expiration_exception` (e.g. a Peak Vault approval given too
 * late) gives the node's reason, in the UI language, with none of wax's error text, and says the transaction
 * may still apply rather than that nothing was sent: the node, or a gateway in front of it, may have taken it.
 * Screen readers hear the toast announced in that language too, and its close button named in it. Reuses
 * MUTE-01's recording (`socialMute`) and flow, like AUTH-ERR-01.
 */

/** hived's rejection of a transaction broadcast after its expiration, trimmed of its stack. */
const TRANSACTION_EXPIRED_ERROR = {
  code: -32003,
  message: 'transaction expiration exception: now < trx_exp: ',
  data: { name: 'transaction_expiration_exception', message: 'transaction expiration exception' }
};

const MESSAGES = [
  {
    locale: 'en',
    announcement: 'Notification',
    close: 'Close',
    texts: enSmartSigner
  },
  {
    locale: 'pl',
    announcement: 'Powiadomienie',
    close: 'Zamknij',
    texts: plSmartSigner
  }
];

test.use({
  fixtureTestName: 'socialMute',
  authenticatedUser: {}
});

for (const { locale, announcement, close, texts } of MESSAGES) {
  test(`TX-EXPIRED-01-${locale} — a broadcast refused for its expiration reads as one that may still apply`, async ({
    page,
    baseURL
  }) => {
    const reason = texts.broadcast_error.node_refused_expiration;
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL ?? '' }]);
    const broadcasts = await rejectBroadcasts(page, TRANSACTION_EXPIRED_ERROR);
    await gotoProfileLoggedIn(page);

    await new ProfilePage(page).muteButton.click();

    // Radix's live region announces the toast with the provider's label in front, for 1 s only
    await expect(page.locator('[role="status"][aria-live]').filter({ hasText: reason })).toHaveText(
      new RegExp(`^${announcement} `)
    );
    const toast = page.getByTestId('broadcast-failed-message');
    await expect(toast.getByTestId('broadcast-failed-reason')).toHaveText(reason);
    await expect(toast.getByText(texts.request_error.broadcast_failed)).toBeVisible();
    await expect(toast.getByTestId('transaction-not-confirmed-id')).toHaveText(/^[0-9a-f]{40}$/);
    await expect(page.locator('li').filter({ has: toast }).locator('[toast-close]')).toHaveAccessibleName(close);
    expect(broadcasts.count).toBeGreaterThan(0);
    await expect(page.getByText(texts.broadcast_error.transaction_expired)).toHaveCount(0);
    await expect(page.getByText(/Wax\w*Error|transaction expiration exception/)).toHaveCount(0);
  });
}
