import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { installBroadcastInterceptor } from '../support/broadcastInterceptor';
import { refuseBroadcasts } from '../support/balanceRejection';
import { confirmBroadcastsInBlocks } from '../support/blockConfirmation';
import { openOtherTab, signOutInTab } from '../support/otherTab';
import { expectLimitOrderCreateOperation, naiAsset } from '../support/walletOperations';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub, storeStubAccountKey } from '../support/walletApiStub';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';

/**
 * Placing a buy or sell order from the market page signs and broadcasts one
 * `limit_order_create_operation` built from the form. Reads come from the stub node
 * (support/walletApiStub.ts: lowest ask 0.251, highest bid 0.249); the broadcast and
 * `verify_authority` are answered by the interceptor. The page's clock is fixed, as the order id
 * and expiration derive from it. A failed order keeps them for its retry, until the wallet's server tells,
 * from the stub node's `transaction_status_api.find_transaction`, that the first one applied.
 */

const HYDRATION_TIMEOUT = 30_000;

/** Randomly generated, of no account. */
const ACTIVE_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';

const NOW = new Date('2026-10-01T12:00:00Z');
/** The form's order id: the current Unix time in seconds. */
const ORDER_ID = NOW.getTime() / 1000;
/** The form's expiration: 27 days on. */
const EXPIRATION = '2026-10-28T12:00:00';

/** What the stub node answers about a transaction, as the wallet's server asks it */
const chain = { status: 'unknown' };

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(undefined, {
    'transaction_status_api.find_transaction': () => ({ status: chain.status })
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context, page }) => {
  chain.status = 'unknown';
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
  await page.clock.setFixedTime(NOW);
});

/**
 * Opens /market signed in and types `amount` into the `form`'s HIVE amount until the form, once
 * hydrated, computes the HBD total `expectedTotal` from it.
 */
const fillMarketForm = async (page: Page, form: 'buy-form' | 'sell-form', amount: string, expectedTotal: string) => {
  await logInAsStubAccount(page, 'active');
  await storeStubAccountKey(page, 'active', ACTIVE_WIF);
  await page.goto(`${WALLET_BASE_PATH}/market`);

  const amountInput = page.getByTestId(`${form}-amount-input`);
  const totalInput = page.getByTestId(`${form}-total-input`);
  await expect(async () => {
    await amountInput.fill(amount);
    await expect(totalInput).toHaveValue(expectedTotal, { timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
};

/** The page's toasts with `title`: the notification list's items, not the announcement Radix reads out. */
const toastsTitled = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });

/** The success toast of a 9 HIVE buy order, in each locale checked. */
const ORDER_PLACED_TOASTS = [
  { locale: 'en', title: 'Order placed', description: 'Buy 9.000 HIVE for 2.259 HBD' },
  { locale: 'pl', title: 'Zlecenie złożone', description: 'Kupno 9,000 HIVE za 2,259 HBD' }
];

const confirmOrder = async (page: Page, form: 'buy-form' | 'sell-form') => {
  await page.getByTestId(`${form}-submit-button`).click();
  await page.getByTestId(`${form}-dialog-ok`).click();
};

test.describe('Market limit order create broadcast', () => {
  test('WALLET-TX-ORDER-CREATE-01 — a buy order sells the HBD total for at least the HIVE amount', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await fillMarketForm(page, 'buy-form', '9', '2.259');
    await expect(page.getByTestId('buy-form-price-input')).toHaveValue('0.251000');
    await confirmOrder(page, 'buy-form');

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectLimitOrderCreateOperation(broadcasts.calls[0], {
      owner: STUB_ACCOUNT,
      orderid: ORDER_ID,
      amount_to_sell: naiAsset('2.259 HBD'),
      min_to_receive: naiAsset('9.000 HIVE'),
      fill_or_kill: false,
      expiration: EXPIRATION
    });
  });

  test('WALLET-TX-ORDER-CREATE-02 — a sell order sells the HIVE amount for at least the HBD total', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await fillMarketForm(page, 'sell-form', '100.5', '25.025');
    await expect(page.getByTestId('sell-form-price-input')).toHaveValue('0.249000');
    await confirmOrder(page, 'sell-form');

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectLimitOrderCreateOperation(broadcasts.calls[0], {
      owner: STUB_ACCOUNT,
      orderid: ORDER_ID,
      amount_to_sell: naiAsset('100.500 HIVE'),
      min_to_receive: naiAsset('25.025 HBD'),
      fill_or_kill: false,
      expiration: EXPIRATION
    });
  });

  test('WALLET-TX-ORDER-CREATE-03 — an amount finer than 0.001 HIVE is rejected, nothing is broadcast and OK works again', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await fillMarketForm(page, 'buy-form', '1.2345', '0.310');
    await confirmOrder(page, 'buy-form');

    await expect(page.getByTestId('asset-precision-message')).toHaveText('The HIVE amount can have at most 3 decimal places.');
    await expect(page.getByTestId('error-toast-content')).toHaveCount(0);
    await expect(page.getByTestId('buy-form-dialog')).toBeHidden();
    expect(broadcasts.calls).toHaveLength(0);

    await page.getByTestId('buy-form-submit-button').click();
    await expect(page.getByTestId('buy-form-dialog-ok')).toBeEnabled();
  });

  test('WALLET-TX-ORDER-CREATE-04 — an order confirmed after a sign-out in another tab is refused as signed out, unsent', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await fillMarketForm(page, 'buy-form', '9', '2.259');
    await page.getByTestId('buy-form-submit-button').click();
    await expect(page.getByTestId('buy-form-dialog')).toBeVisible();

    await signOutInTab(await openOtherTab(page));
    await page.getByTestId('buy-form-dialog-ok').click();

    await expect(page.getByTestId('signed-out-message')).toHaveText('You are signed out. Sign in and try again.');
    expect(broadcasts.calls).toHaveLength(0);
  });

  test('WALLET-TX-ORDER-CREATE-05 — clicks on OK while the order is in flight place one order', async ({ page }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    let heldBroadcasts = 0;
    let releaseBroadcast = () => {};
    const broadcastHeld = new Promise<void>((resolve) => {
      releaseBroadcast = resolve;
    });
    // Registered after the interceptor, so it runs first: holds each broadcast, then hands it on.
    await page.route(
      (url) => url.hostname === '127.0.0.1' && url.port === String(FIXTURE_API_PORT),
      async (route) => {
        if ((route.request().postData() ?? '').includes('broadcast_transaction')) {
          heldBroadcasts += 1;
          await broadcastHeld;
        }
        await route.fallback();
      }
    );
    await fillMarketForm(page, 'buy-form', '9', '2.259');
    await page.getByTestId('buy-form-submit-button').click();

    const ok = page.getByTestId('buy-form-dialog-ok');
    await ok.click({ clickCount: 3 });
    await expect(ok).toBeDisabled();
    await ok.click({ force: true });
    await expect.poll(() => heldBroadcasts).toBe(1);

    releaseBroadcast();
    await broadcasts.waitForCount(1);
    await expect(page.getByTestId('buy-form-dialog')).toBeHidden();
    expect(heldBroadcasts).toBe(1);
    expect(broadcasts.calls).toHaveLength(1);
  });

  for (const { locale, title, description } of ORDER_PLACED_TOASTS) {
    test(`WALLET-TX-ORDER-CREATE-06-${locale} — a placed order shows one success toast naming the amounts`, async ({
      page,
      context,
      baseURL
    }) => {
      await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL }]);
      const broadcasts = await installBroadcastInterceptor(page);
      await confirmBroadcastsInBlocks(page);
      await fillMarketForm(page, 'buy-form', '9', '2.259');
      await confirmOrder(page, 'buy-form');

      await broadcasts.waitForCount(1);
      const toast = toastsTitled(page, title);
      await expect(toast).toHaveCount(1);
      await expect(toast).toContainText(description);
      await expect(page.getByTestId('error-toast-content')).toHaveCount(0);
    });
  }

  test('WALLET-TX-ORDER-CREATE-07 — once a retried order is found applied, the next order draws a new id', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const node = { abortBroadcasts: true };
    // Registered after the interceptor, so it runs first: the first order reaches no node, and may still apply
    const unanswered = await refuseBroadcasts(page, (route) =>
      node.abortBroadcasts ? route.abort('connectionreset') : route.fallback()
    );
    await fillMarketForm(page, 'buy-form', '9', '2.259');
    await confirmOrder(page, 'buy-form');
    await unanswered.waitForCount(1);
    await expect(page.getByTestId('buy-form-dialog')).toBeHidden();

    chain.status = 'within_irreversible_block';
    await confirmOrder(page, 'buy-form');
    await expect(
      page.getByTestId('transaction-not-confirmed-message').getByText(enSmartSigner.request_error.earlier_applied)
    ).toBeVisible();
    expect(unanswered.calls).toHaveLength(1);

    node.abortBroadcasts = false;
    const later = new Date(NOW.getTime() + 60_000);
    await page.clock.setFixedTime(later);
    await page.getByTestId('buy-form-amount-input').fill('8');
    await expect(page.getByTestId('buy-form-total-input')).toHaveValue('2.008');
    await confirmOrder(page, 'buy-form');
    await broadcasts.waitForCount(1);
    expectLimitOrderCreateOperation(broadcasts.calls[0], {
      owner: STUB_ACCOUNT,
      orderid: later.getTime() / 1000,
      amount_to_sell: naiAsset('2.008 HBD'),
      min_to_receive: naiAsset('8.000 HIVE'),
      fill_or_kill: false,
      expiration: '2026-10-28T12:01:00'
    });
  });
});
