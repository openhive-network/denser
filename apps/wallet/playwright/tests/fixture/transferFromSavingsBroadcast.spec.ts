import type { Server } from 'node:http';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { openBalanceMenuDialog } from '../support/balanceMenu';
import { WALLET_BASE_PATH } from '../support/basePath';
import { installBroadcastInterceptor } from '../support/broadcastInterceptor';
import { DUPLICATE_ID_REFUSAL, refuseBroadcasts } from '../support/balanceRejection';
import { expectTransferFromSavingsOperation, naiAsset } from '../support/walletOperations';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';
import {
  STUB_ACCOUNT,
  fullAccount,
  logInAsStubAccount,
  startWalletApiStub,
  storeStubAccountKey
} from '../support/walletApiStub';

/**
 * "Withdraw HIVE" / "Withdraw HIVE DOLLARS" from the savings balance menus broadcasts one
 * `transfer_from_savings_operation` back to the owner (the dialog's basic mode), with no memo and
 * a request id of the current Unix time in seconds, fixed here by the page clock. Reads come from
 * the stub node (support/walletApiStub.ts), here with 4.321 HIVE and $1.250 HBD in savings; the
 * broadcast is answered by the interceptor. A withdrawal whose broadcast may still apply keeps its
 * request id, so a retry from the dialog opened again is the same transaction, sent again unsigned; after a
 * reload, the request id is still kept, so the same withdrawal is held back while the stub node's
 * `transaction_status_api.find_transaction` answers `unknown`. A node's refusal of the request id as used
 * may come from a node that forwarded the withdrawal all the same: it keeps the request id too.
 */

/** Randomly generated, of no account. */
const ACTIVE_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';

const NOW = new Date('2026-10-01T12:00:00Z');
const REQUEST_ID = NOW.getTime() / 1000;

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(FIXTURE_API_PORT, {
    'database_api.find_accounts': ({ accounts = [] }) => ({
      accounts: accounts.map((name) =>
        fullAccount({
          name,
          posting_json_metadata: '',
          json_metadata: '',
          savings_balance: { amount: '4321', precision: 3, nai: '@@000000021' },
          savings_hbd_balance: { amount: '1250', precision: 3, nai: '@@000000013' }
        })
      )
    })
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

/** Opens the withdraw dialog of the savings balance whose menu button starts with `balance`. */
const openWithdrawDialog = async (page: Page, balance: RegExp, item: string): Promise<Locator> => {
  await page.clock.setFixedTime(NOW);
  await logInAsStubAccount(page, 'active');
  await storeStubAccountKey(page, 'active', ACTIVE_WIF);
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);
  return openBalanceMenuDialog(page, page.getByRole('button').filter({ hasText: balance }), item, 'Savings Withdraw');
};

const submitAmount = async (dialog: Locator, amount: string) => {
  await dialog.getByPlaceholder('Amount').fill(amount);
  await dialog.getByRole('button', { name: 'Next' }).click();
};

const reopenWithdrawDialog = (page: Page): Promise<Locator> =>
  openBalanceMenuDialog(
    page,
    page.getByRole('button').filter({ hasText: /^4\.321 HIVE/ }),
    'Withdraw HIVE',
    'Savings Withdraw'
  );

const confirmDialog = (page: Page) => page.getByRole('dialog', { name: 'Confirm Savings Withdrawal' });

const requestIdField = (page: Page) => confirmDialog(page).getByRole('textbox').last();

test.describe('Transfer from savings broadcast', () => {
  test('WALLET-TX-SAVINGS-OUT-01 — withdrawing HIVE sends it back to the owner', async ({ page }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const dialog = await openWithdrawDialog(page, /^4\.321 HIVE/, 'Withdraw HIVE');
    await submitAmount(dialog, '4.3');
    await expect(requestIdField(page)).toHaveValue(String(REQUEST_ID));
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectTransferFromSavingsOperation(broadcasts.calls[0], {
      from: STUB_ACCOUNT,
      to: STUB_ACCOUNT,
      amount: naiAsset('4.300 HIVE'),
      memo: '',
      request_id: REQUEST_ID
    });
  });

  test('WALLET-TX-SAVINGS-OUT-02 — withdrawing HBD broadcasts an HBD amount', async ({ page }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const dialog = await openWithdrawDialog(page, /^\$1\.250/, 'Withdraw HIVE DOLLARS');
    await submitAmount(dialog, '1.25');
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectTransferFromSavingsOperation(broadcasts.calls[0], {
      from: STUB_ACCOUNT,
      to: STUB_ACCOUNT,
      amount: naiAsset('1.250 HBD'),
      memo: '',
      request_id: REQUEST_ID
    });
  });

  test('WALLET-TX-SAVINGS-OUT-03 — more than the savings balance is refused and broadcasts nothing', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const dialog = await openWithdrawDialog(page, /^4\.321 HIVE/, 'Withdraw HIVE');
    await submitAmount(dialog, '4.322');

    await expect(dialog.getByText('Insufficient funds.')).toBeVisible();
    await expect(confirmDialog(page)).toBeHidden();
    expect(broadcasts.calls).toHaveLength(0);
  });

  test('WALLET-TX-SAVINGS-OUT-04 — a withdrawal that timed out, retried from the dialog opened again, sends the same transaction', async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    // Nothing reaches the node, and no block is seen to include the withdrawal: it may still apply
    const unanswered = await refuseBroadcasts(page, (route) => route.abort('connectionreset'));
    const dialog = await openWithdrawDialog(page, /^4\.321 HIVE/, 'Withdraw HIVE');
    await submitAmount(dialog, '4.3');
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await unanswered.waitForCount(1);
    await expect(page.getByTestId('transaction-not-confirmed-message')).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toBeHidden();

    // A later second would draw a later request id
    await page.clock.setFixedTime(new Date(NOW.getTime() + 5000));
    const reopened = await openBalanceMenuDialog(
      page,
      page.getByRole('button').filter({ hasText: /^4\.321 HIVE/ }),
      'Withdraw HIVE',
      'Savings Withdraw'
    );
    await submitAmount(reopened, '4.3');
    await expect(requestIdField(page)).toHaveValue(String(REQUEST_ID));
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await unanswered.waitForCount(2);

    // The same signed transaction: same request id, same signatures
    expect(unanswered.calls[1].params).toEqual(unanswered.calls[0].params);
    expectTransferFromSavingsOperation(unanswered.calls[1], {
      from: STUB_ACCOUNT,
      to: STUB_ACCOUNT,
      amount: naiAsset('4.300 HIVE'),
      memo: '',
      request_id: REQUEST_ID
    });
  });

  test("WALLET-TX-SAVINGS-OUT-06 — a withdrawal a node answered with the chain's id refusal, retried, sends the same transaction", async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    const refused = await refuseBroadcasts(page, DUPLICATE_ID_REFUSAL);
    const dialog = await openWithdrawDialog(page, /^4\.321 HIVE/, 'Withdraw HIVE');
    await submitAmount(dialog, '4.3');
    await expect(requestIdField(page)).toHaveValue(String(REQUEST_ID));
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await refused.waitForCount(1);
    await expect(page.getByTestId('broadcast-failed-message')).toBeVisible({ timeout: 20_000 });
    await expect(confirmDialog(page)).toBeHidden();

    // A later second would draw a later request id
    await page.clock.setFixedTime(new Date(NOW.getTime() + 5000));
    const retry = (await dialog.isVisible()) ? dialog : await reopenWithdrawDialog(page);
    await submitAmount(retry, '4.3');
    await expect(requestIdField(page)).toHaveValue(String(REQUEST_ID));
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await refused.waitForCount(2);

    // The same signed transaction: nothing new signed
    expect(refused.calls[1].params).toEqual(refused.calls[0].params);
    expectTransferFromSavingsOperation(refused.calls[1], {
      from: STUB_ACCOUNT,
      to: STUB_ACCOUNT,
      amount: naiAsset('4.300 HIVE'),
      memo: '',
      request_id: REQUEST_ID
    });
  });

  test("WALLET-TX-SAVINGS-OUT-07 — after a reload, a withdrawal a node answered with the chain's id refusal keeps its request id and is held back", async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    const refused = await refuseBroadcasts(page, DUPLICATE_ID_REFUSAL);
    const dialog = await openWithdrawDialog(page, /^4\.321 HIVE/, 'Withdraw HIVE');
    await submitAmount(dialog, '4.3');
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await refused.waitForCount(1);
    await expect(page.getByTestId('broadcast-failed-message')).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await page.clock.setFixedTime(new Date(NOW.getTime() + 5000));
    const reloaded = await reopenWithdrawDialog(page);
    await submitAmount(reloaded, '4.3');
    await expect(requestIdField(page)).toHaveValue(String(REQUEST_ID));
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();

    const pending = enSmartSigner.request_error.earlier_may_still_apply.split('{{time}}')[0];
    await expect(page.getByTestId('transaction-not-confirmed-message').filter({ hasText: pending })).toBeVisible({
      timeout: 20_000
    });
    expect(refused.calls).toHaveLength(1);
  });

  test('WALLET-TX-SAVINGS-OUT-05 — after a reload, the same withdrawal keeps its request id and is held back while the first may still apply', async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    const unanswered = await refuseBroadcasts(page, (route) => route.abort('connectionreset'));
    const dialog = await openWithdrawDialog(page, /^4\.321 HIVE/, 'Withdraw HIVE');
    await submitAmount(dialog, '4.3');
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await unanswered.waitForCount(1);
    await expect(page.getByTestId('transaction-not-confirmed-message')).toBeVisible({ timeout: 20_000 });

    await page.reload();
    // A later second would draw a later request id
    await page.clock.setFixedTime(new Date(NOW.getTime() + 5000));
    const reloaded = await openBalanceMenuDialog(
      page,
      page.getByRole('button').filter({ hasText: /^4\.321 HIVE/ }),
      'Withdraw HIVE',
      'Savings Withdraw'
    );
    await submitAmount(reloaded, '4.3');
    await expect(requestIdField(page)).toHaveValue(String(REQUEST_ID));
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();

    const pending = enSmartSigner.request_error.earlier_may_still_apply.split('{{time}}')[0];
    await expect(page.getByTestId('transaction-not-confirmed-message').filter({ hasText: pending })).toBeVisible({
      timeout: 20_000
    });
    // Nothing signed or sent a second time
    expect(unanswered.calls).toHaveLength(1);
  });
});
