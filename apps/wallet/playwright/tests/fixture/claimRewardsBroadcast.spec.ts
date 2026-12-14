import type { Server } from 'node:http';
import { test, expect, type Page, type Route } from '@playwright/test';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';
import { WALLET_BASE_PATH } from '../support/basePath';
import { BROADCAST_METHODS, installBroadcastInterceptor } from '../support/broadcastInterceptor';
import { expectClaimRewardBalanceOperation, naiAsset, type NaiAsset } from '../support/walletOperations';
import {
  STUB_ACCOUNT,
  fullAccount,
  logInAsStubAccount,
  startWalletApiStub,
  storeStubAccountKey
} from '../support/walletApiStub';

/**
 * Redeeming rewards from the transfers page's rewards banner signs and broadcasts one
 * `claim_reward_balance_operation` carrying the account's pending reward balances as the node
 * reports them. Reads come from the stub node (support/walletApiStub.ts), its accounts holding
 * `rewards`; the broadcast and `verify_authority` are answered by the interceptor. Claiming needs
 * the posting key, so the active-key WIF session stores the account's posting key as well. A claim
 * the node rejects shows only the error toast, giving the node's reason in the app's words and saying
 * the claim may still apply (the node may have taken it) and that sending it again resends the same
 * transaction, and the banner re-reads the account.
 */

const HYDRATION_TIMEOUT = 30_000;

/** Randomly generated, of no account. */
const ACTIVE_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';
/** Randomly generated, of no account. */
const POSTING_WIF = '5JSTSDF5nUcChE6SeyWG28ktUevv1Bg6rUnmueRQw2cxyGqE4oT';

interface RewardBalances {
  reward_hive_balance: NaiAsset;
  reward_hbd_balance: NaiAsset;
  /** The HP the banner shows for `reward_vesting_balance`. */
  reward_vesting_hive: NaiAsset;
  reward_vesting_balance: NaiAsset;
}

const NO_REWARDS: RewardBalances = {
  reward_hive_balance: naiAsset('0.000 HIVE'),
  reward_hbd_balance: naiAsset('0.000 HBD'),
  reward_vesting_hive: naiAsset('0.000 HIVE'),
  reward_vesting_balance: naiAsset('0.000000 VESTS')
};

let rewards: RewardBalances = NO_REWARDS;
let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(undefined, {
    'database_api.find_accounts': ({ accounts = [] }) => ({
      accounts: accounts.map((name) => fullAccount({ name, ...rewards }))
    })
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context }) => {
  rewards = NO_REWARDS;
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

const openOwnTransfersPage = async (page: Page) => {
  await logInAsStubAccount(page, 'active');
  await storeStubAccountKey(page, 'active', ACTIVE_WIF);
  await storeStubAccountKey(page, 'posting', POSTING_WIF);
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);
};

const SUCCESS_TOAST_TITLE = 'Transaction Success';

/** hived's answer to a claim of more than the account's pending rewards. */
const CLAIM_TOO_MUCH_REJECTION = {
  code: -32003,
  message: 'Assert Exception:reward_hive <= acnt.reward_hive_balance: Cannot claim that much HIVE. Claim: 0.001 HIVE Actual: 0.000 HIVE',
  data: {
    code: 10,
    name: 'assert_exception',
    message: 'Assert Exception',
    stack: [
      {
        context: {
          level: 'error',
          file: 'hive_evaluator.cpp',
          line: 2876,
          method: 'do_apply',
          hostname: '',
          thread_name: 'th_a',
          timestamp: '2026-11-09T17:00:00'
        },
        format: 'Cannot claim that much HIVE. Claim: ${c} Actual: ${a}',
        data: { c: '0.001 HIVE', a: '0.000 HIVE' }
      }
    ]
  }
};

const REWARDS_ALREADY_CLAIMED_REASON = enSmartSigner.broadcast_error.node_refused_rewards_already_claimed;
/** The words of `request_error.pending_until` after its `{{time}}` */
const RESENDS_SAME_TRANSACTION = enSmartSigner.request_error.pending_until.split('{{time}}')[1].replace(/^\. /, '');

/**
 * Answers every broadcast with CLAIM_TOO_MUCH_REJECTION, the stub node then holding no rewards (as
 * after a claim from another tab), and returns how many were answered.
 */
const rejectBroadcasts = async (page: Page) => {
  const rejected = { count: 0 };
  await page.route(
    (url) => url.hostname === '127.0.0.1',
    (route: Route) => {
      let body: { method?: unknown; id?: unknown } | null;
      try {
        body = route.request().postDataJSON();
      } catch {
        return route.fallback();
      }
      if (typeof body?.method !== 'string' || !BROADCAST_METHODS.has(body.method)) return route.fallback();
      rejected.count++;
      rewards = NO_REWARDS;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, error: CLAIM_TOO_MUCH_REJECTION })
      });
    }
  );
  return rejected;
};

const redeemButton = (page: Page) => page.getByRole('button', { name: 'Redeem Rewards (Transfer To Balance)' });

test.describe('Claim rewards broadcast', () => {
  test('WALLET-TX-CLAIM-01 — redeeming broadcasts the pending HIVE, HBD and VESTS rewards', async ({ page }) => {
    rewards = {
      reward_hive_balance: naiAsset('1.234 HIVE'),
      reward_hbd_balance: naiAsset('0.567 HBD'),
      reward_vesting_hive: naiAsset('2.001 HIVE'),
      reward_vesting_balance: naiAsset('3628.012345 VESTS')
    };
    const broadcasts = await installBroadcastInterceptor(page);
    await openOwnTransfersPage(page);

    await expect(page.getByText('Your current rewards: 1.234 HIVE, 0.567 HBD, and 2.001 HP')).toBeVisible({
      timeout: HYDRATION_TIMEOUT
    });
    // The button renders only once the client knows the signed-in user, i.e. after hydration.
    await redeemButton(page).click({ timeout: HYDRATION_TIMEOUT });

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectClaimRewardBalanceOperation(broadcasts.calls[0], {
      account: STUB_ACCOUNT,
      reward_hive: naiAsset('1.234 HIVE'),
      reward_hbd: naiAsset('0.567 HBD'),
      reward_vests: naiAsset('3628.012345 VESTS')
    });
  });

  test('WALLET-TX-CLAIM-02 — redeeming HBD rewards alone broadcasts zero HIVE and VESTS', async ({ page }) => {
    rewards = { ...NO_REWARDS, reward_hbd_balance: naiAsset('0.001 HBD') };
    const broadcasts = await installBroadcastInterceptor(page);
    await openOwnTransfersPage(page);

    await expect(page.getByText('Your current rewards: 0.001 HBD', { exact: true })).toBeVisible({
      timeout: HYDRATION_TIMEOUT
    });
    await redeemButton(page).click({ timeout: HYDRATION_TIMEOUT });

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectClaimRewardBalanceOperation(broadcasts.calls[0], {
      account: STUB_ACCOUNT,
      reward_hive: naiAsset('0.000 HIVE'),
      reward_hbd: naiAsset('0.001 HBD'),
      reward_vests: naiAsset('0.000000 VESTS')
    });
  });

  test('WALLET-TX-CLAIM-03 — with no pending rewards there is nothing to redeem and nothing is broadcast', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await openOwnTransfersPage(page);

    // The owner's balance menu opens only once the page has hydrated with the signed-in user.
    const menuTrigger = page.getByTestId('wallet-hive-value').getByRole('button');
    const menu = page.getByRole('menu');
    await expect(async () => {
      await menuTrigger.click();
      await expect(menu).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: HYDRATION_TIMEOUT });
    await page.keyboard.press('Escape');

    await expect(page.getByText('Your current rewards:')).toHaveCount(0);
    await expect(redeemButton(page)).toHaveCount(0);
    expect(broadcasts.calls).toHaveLength(0);
  });

  test('WALLET-TX-CLAIM-04 — a claim the node rejects says it may still apply and the banner re-reads the account', async ({
    page
  }) => {
    rewards = { ...NO_REWARDS, reward_hive_balance: naiAsset('0.001 HIVE') };
    await installBroadcastInterceptor(page);
    const rejected = await rejectBroadcasts(page);
    await openOwnTransfersPage(page);

    await redeemButton(page).click({ timeout: HYDRATION_TIMEOUT });

    const errorToast = page.getByTestId('error-toast-content');
    await expect(errorToast).toHaveCount(1);
    await expect(errorToast).toContainText(REWARDS_ALREADY_CLAIMED_REASON);
    const failedMessage = page.getByTestId('broadcast-failed-message');
    await expect(failedMessage.getByText(enSmartSigner.request_error.broadcast_failed)).toBeVisible();
    await expect(failedMessage.getByTestId('transaction-not-confirmed-until')).toContainText(RESENDS_SAME_TRANSACTION);
    await expect(failedMessage.getByTestId('transaction-not-confirmed-id')).toHaveText(/^[0-9a-f]{40}$/);
    await expect(page.getByText(/nothing was (claimed|sent)/)).toHaveCount(0);
    await expect(errorToast).not.toContainText('WaxInsufficientBalanceError');
    await expect(errorToast).not.toContainText('[object Object]');
    expect(rejected.count).toBeGreaterThan(0);
    await expect(page.getByText(SUCCESS_TOAST_TITLE, { exact: true })).toHaveCount(0);
    await expect(page.getByText('Your current rewards:')).toHaveCount(0);
  });
});
