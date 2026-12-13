import type { Server } from 'node:http';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { installBroadcastInterceptor } from '../support/broadcastInterceptor';
import { expectWithdrawVestingOperation, naiAsset } from '../support/walletOperations';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub, storeStubAccountKey } from '../support/walletApiStub';
import {
  VESTING_CONVERSION_UNAVAILABLE,
  expectConfirmationValues,
  failVestingTotalsRoute,
  lowerBrowserVestingFund
} from '../support/vestingTotals';

/**
 * Power down from the HIVE POWER balance menu validates the amount, then opens a confirmation of the
 * account, the HP and the VESTS that HP is worth at the vesting totals of the wallet's server
 * (`GET /api/vesting-totals`, read from the stub node: 180,000,000.000 HIVE for
 * 330,000,000,000.000000 VESTS, so 3 HP is 5,500 VESTS), whatever the browser's node answers; its OK
 * signs and broadcasts one `withdraw_vesting_operation` of exactly those VESTS. An amount the form
 * refuses, a Cancel in the confirmation or a server that cannot answer the totals broadcasts
 * nothing. Reads come from the stub node (support/walletApiStub.ts); the broadcast and
 * `verify_authority` are answered by the interceptor, so the key signing it belongs to no account.
 */

const HYDRATION_TIMEOUT = 30_000;

/** Randomly generated, of no account. */
const ACTIVE_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub();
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

/** Opens the Power Down dialog of STUB_ACCOUNT's transfers page, logged in with its active key. */
const openPowerDownDialog = async (page: Page) => {
  await logInAsStubAccount(page, 'active');
  await storeStubAccountKey(page, 'active', ACTIVE_WIF);
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);

  const menuTrigger = page.getByTestId('wallet-hive-power').getByRole('button');
  const menu = page.getByRole('menu');
  await expect(async () => {
    await menuTrigger.click();
    await expect(menu).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
  await menu.getByText('Power Down', { exact: true }).click();
  return page.getByRole('dialog', { name: 'Power Down', exact: true });
};

const CONFIRM_TITLE = 'Confirm Power Down';

const confirmation = (page: Page) => page.getByRole('dialog', { name: CONFIRM_TITLE });

/** Fills `amount` in the Power Down dialog and presses its Power Down button. */
const submitPowerDown = async (dialog: Locator, amount: string) => {
  await dialog.getByPlaceholder('Amount').fill(amount);
  await dialog.getByRole('button', { name: 'Power Down', exact: true }).click();
};

test.describe('Power down broadcast', () => {
  test("WALLET-TX-POWERDOWN-01 — powering down confirms and broadcasts the VESTS of the HP at the server's totals", async ({
    page
  }) => {
    await lowerBrowserVestingFund(page);
    const broadcasts = await installBroadcastInterceptor(page);
    const dialog = await openPowerDownDialog(page);

    await submitPowerDown(dialog, '3');

    const confirm = confirmation(page);
    await expect(confirm.getByRole('heading', { name: CONFIRM_TITLE })).toBeFocused();
    await expectConfirmationValues(confirm, [STUB_ACCOUNT, '3.000 HP', '5,500.000000 VESTS']);
    expect(broadcasts.calls).toHaveLength(0);
    await confirm.getByRole('button', { name: 'OK' }).click();

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectWithdrawVestingOperation(broadcasts.calls[0], {
      account: STUB_ACCOUNT,
      vesting_shares: naiAsset('5500.000000 VESTS')
    });
  });

  test('WALLET-TX-POWERDOWN-02 — an amount the form cannot take shows a field error and broadcasts nothing', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const dialog = await openPowerDownDialog(page);
    const amount = dialog.getByPlaceholder('Amount');

    // The untouched field holds 0, which on the chain would cancel a running power down.
    await dialog.getByRole('button', { name: 'Power Down', exact: true }).click();
    await expect(dialog.getByText('Amount must be positive.')).toBeVisible();
    await expect(amount).toHaveAttribute('aria-invalid', 'true');

    for (const [typed, error] of [
      ['1,000', 'Amount is not a valid number.'],
      ['', "Amount can't be empty."],
      ['0', 'Amount must be positive.'],
      ['900.001', 'Insufficient funds.'],
      ['1.2345', 'Use only 3 digits of precision']
    ]) {
      await submitPowerDown(dialog, typed);
      await expect(dialog.getByText(error, { exact: true }), typed).toBeVisible();
    }

    await expect(confirmation(page)).toHaveCount(0);
    await expect(dialog).toBeVisible();
    expect(broadcasts.calls).toHaveLength(0);
  });

  test('WALLET-TX-POWERDOWN-03 — Cancel in the confirmation broadcasts nothing', async ({ page }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const dialog = await openPowerDownDialog(page);

    await submitPowerDown(dialog, '3');
    await confirmation(page).getByRole('button', { name: 'Cancel' }).click();

    await expect(confirmation(page)).toHaveCount(0);
    await expect(dialog).toBeVisible();
    expect(broadcasts.calls).toHaveLength(0);
  });

  test("WALLET-TX-POWERDOWN-04 — nothing is confirmed or broadcast while the wallet's server cannot answer the vesting totals", async ({
    page
  }) => {
    await failVestingTotalsRoute(page);
    const broadcasts = await installBroadcastInterceptor(page);
    const dialog = await openPowerDownDialog(page);

    await submitPowerDown(dialog, '3');

    await expect(dialog.getByRole('alert')).toHaveText(VESTING_CONVERSION_UNAVAILABLE);
    await expect(confirmation(page)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Power Down', exact: true })).toBeEnabled();
    expect(broadcasts.calls).toHaveLength(0);
  });
});
