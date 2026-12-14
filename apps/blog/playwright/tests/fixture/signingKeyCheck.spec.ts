import type { Page, Route } from '@playwright/test';
import { KeyType } from '@smart-signer/types/common';
import enSmartSigner from '@smart-signer/locales/en/smart-signer.json';
import { test, expect } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import { FIXTURE_POSTING_PUBLIC_KEY } from '../support/fixture-auth/constants';
import { HomePage } from '../support/pages/homePage';
import { VOTER, gotoTrendingLoggedIn } from '../support/postVotingContext';
import { toastRegion } from '../support/toasts';

/**
 * The signers' key check refuses, before anything is sent, a signature by a key the account does not
 * accept for the role, and passes one by a key it holds on to the broadcast (VOTE-01 votes with the
 * seeded key, one of the account's posting keys).
 *
 *   KEY-CHECK-01 – a vote signed with a key no account holds: the "no authority" message, no broadcast
 *   KEY-CHECK-02 – the same when the account's posting authority also grants to an account that grants
 *                  to another of its own (two levels, all the chain follows)
 *   KEY-CHECK-03 – with that grant, the account's own key reaches the broadcast
 *
 * Reuses the `postVoting` recording. The session signs with the key stored in this tab, written over
 * the seeded one for a stranger's.
 */

test.use({ fixtureTestName: 'postVoting', authenticatedUser: {} });

const FIXTURE_PROXY_PORT = 8200;
/** A posting key of no account */
const STRANGER_WIF = '5JiSyXzJvAUH7y8uyrP1aWMMi19beTmLdZ9GBBfz3UzuTQw7ZBk';
const GRANTED_ACCOUNT = 'app';
/** The account GRANTED_ACCOUNT grants its posting authority to; answered as none */
const SECOND_LEVEL_ACCOUNT = 'deeper';
/** A key of GRANTED_ACCOUNT's owner and active authorities, which no posting check weighs */
const GRANTED_ACCOUNT_KEY = 'STM6aGPtxMUGnTPfKLSxdwCHbximSJxzrRjeQmwRW9BRCdrFotKLs';
const EN_MISSING_AUTHORITY = enSmartSigner.auth_error.missing_authority;

/** Stores `wif` as the session's posting key, over the seeded one, on every navigation */
async function signWith(page: Page, wif: string): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key: `wif.${VOTER}@${KeyType.posting}`, value: JSON.stringify(wif) }
  );
}

const keyAuthority = (key: string) => ({ weight_threshold: 1, account_auths: [], key_auths: [[key, 1]] });

/**
 * Answers VOTER's `find_accounts` with a posting authority of its own key granted also to
 * GRANTED_ACCOUNT, GRANTED_ACCOUNT's read with a posting authority granted to SECOND_LEVEL_ACCOUNT, and
 * that one's read with none. Registered after the broadcast interceptor, which passes reads on to the
 * network.
 */
async function grantPostingOnward(page: Page): Promise<void> {
  const posting = { ...keyAuthority(FIXTURE_POSTING_PUBLIC_KEY), account_auths: [[GRANTED_ACCOUNT, 1]] };
  const granted = {
    name: GRANTED_ACCOUNT,
    owner: keyAuthority(GRANTED_ACCOUNT_KEY),
    active: keyAuthority(GRANTED_ACCOUNT_KEY),
    posting: { weight_threshold: 1, account_auths: [[SECOND_LEVEL_ACCOUNT, 1]], key_auths: [] }
  };
  const forged: Record<string, object[]> = { [GRANTED_ACCOUNT]: [granted], [SECOND_LEVEL_ACCOUNT]: [] };
  await page.route(
    (url) => url.hostname === 'localhost' && url.port === String(FIXTURE_PROXY_PORT),
    async (route: Route) => {
      const body: { id?: unknown; method?: string; params?: { accounts?: string[] } } | null =
        route.request().method() === 'POST' ? route.request().postDataJSON() : null;
      const accounts = body?.method === 'database_api.find_accounts' ? body.params?.accounts : undefined;
      const forgedRead = accounts?.length === 1 ? forged[accounts[0]] : undefined;
      if (forgedRead) return route.fulfill({ json: { jsonrpc: '2.0', id: body?.id, result: { accounts: forgedRead } } });
      if (!accounts?.includes(VOTER)) return route.fallback();
      const response = await route.fetch();
      const json: { result: { accounts: { name: string }[] } } = await response.json();
      json.result.accounts = json.result.accounts.map((account) =>
        account.name === VOTER ? { ...account, posting } : account
      );
      return route.fulfill({ response, json });
    }
  );
}

async function voteOnFirstPost(page: Page): Promise<void> {
  await gotoTrendingLoggedIn(page);
  await new HomePage(page).getFirstPostUpvoteButton.click();
}

test.describe('Signing key check', () => {
  test('KEY-CHECK-01 — a key the account does not hold is refused before anything is sent', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await signWith(page, STRANGER_WIF);

    await voteOnFirstPost(page);

    await expect(toastRegion(page).getByText(EN_MISSING_AUTHORITY)).toBeVisible();
    expect(broadcast.calls).toHaveLength(0);
  });

  test('KEY-CHECK-02 — a posting authority granted onward still refuses a stranger\'s key', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await grantPostingOnward(page);
    await signWith(page, STRANGER_WIF);

    await voteOnFirstPost(page);
    await expect(toastRegion(page).getByText(EN_MISSING_AUTHORITY)).toBeVisible();
    expect(broadcast.calls).toHaveLength(0);
  });

  test('KEY-CHECK-03 — with a grant onward, the account\'s own key reaches the broadcast', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await grantPostingOnward(page);

    await voteOnFirstPost(page);
    await broadcast.waitForCount(1);
  });
});
