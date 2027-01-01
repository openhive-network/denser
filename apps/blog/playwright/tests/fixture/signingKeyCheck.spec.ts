import type { Page, Route } from '@playwright/test';
import { KeyType } from '@smart-signer/types/common';
import enSmartSigner from '@smart-signer/locales/en/smart-signer.json';
import { test, expect } from '../support/fixture-proxy-test';
import { expectVoteOperation, installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import { FIXTURE_POSTING_PUBLIC_KEY, FIXTURE_POSTING_WIF, STRANGER_WIF } from '../support/fixture-auth/constants';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import {
  FIRST_POST_AUTHOR,
  FIRST_POST_PERMLINK,
  FULL_UPVOTE,
  VOTER,
  gotoTrendingLoggedIn
} from '../support/postVotingContext';
import { toastRegion } from '../support/toasts';

/**
 * The signers' key check refuses, before anything is sent, a signature by a key the account does not
 * accept for the role, and passes one by a key it holds on to the broadcast (VOTE-01 votes with the
 * seeded key, one of the account's posting keys). A saved key it refuses, as it does one the account has
 * replaced since, counts as none saved: the user is asked for the key. Until they were asked, 01 and 02
 * ended with the "no authority" message in a toast, at every vote.
 *
 *   KEY-CHECK-01 – a vote with a saved key no account holds: the key prompt, with the "no authority"
 *                  message, and no broadcast
 *   KEY-CHECK-02 – the same when the account's posting authority also grants to an account that grants
 *                  to another of its own (two levels, all the chain follows)
 *   KEY-CHECK-03 – with that grant, the account's own key reaches the broadcast
 *   KEY-CHECK-04 – the account's key typed into that prompt sends the vote once, and the saved one goes
 *   KEY-CHECK-05 – that prompt closed: no broadcast, no error, and the saved key stays
 *
 * Reuses the `postVoting` recording. The session signs with the posting key saved in the browser, written
 * over the seeded one for a stranger's.
 */

test.use({ fixtureTestName: 'postVoting', authenticatedUser: {} });

const FIXTURE_PROXY_PORT = 8200;
const GRANTED_ACCOUNT = 'app';
/** The account GRANTED_ACCOUNT grants its posting authority to; answered as none */
const SECOND_LEVEL_ACCOUNT = 'deeper';
/** A key of GRANTED_ACCOUNT's owner and active authorities, which no posting check weighs */
const GRANTED_ACCOUNT_KEY = 'STM6aGPtxMUGnTPfKLSxdwCHbximSJxzrRjeQmwRW9BRCdrFotKLs';
const EN_REPLACED_KEY = enSmartSigner.broadcast_error.remembered_posting_key_not_authorized;
const SAVED_KEY_ENTRY = `wif.${VOTER}@${KeyType.posting}`;
// The key prompt opens once the signing stack (wax, Beekeeper) loaded, signed and checked the key
const KEY_PROMPT_TIMEOUT_MS = 30_000;

/** Stores `wif` as the session's posting key, over the seeded one, on every navigation */
async function signWith(page: Page, wif: string): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key: SAVED_KEY_ENTRY, value: JSON.stringify(wif) }
  );
}

const savedKey = (page: Page): Promise<string | null> =>
  page.evaluate((key) => window.localStorage.getItem(key), SAVED_KEY_ENTRY);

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

/** Votes with a saved key the account does not hold; resolves with the key prompt that opens, saying why */
async function voteWithRefusedKey(page: Page): Promise<LoginForm> {
  await signWith(page, STRANGER_WIF);
  await voteOnFirstPost(page);
  const keyPrompt = new LoginForm(page);
  await expect(keyPrompt.headerEnterYourKey).toBeVisible({ timeout: KEY_PROMPT_TIMEOUT_MS });
  await expect(keyPrompt.keyPromptReason).toHaveText(EN_REPLACED_KEY);
  return keyPrompt;
}

test.describe('Signing key check', () => {
  test('KEY-CHECK-01 — a saved key the account does not hold is asked for anew before anything is sent', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);

    await voteWithRefusedKey(page);

    expect(broadcast.calls).toHaveLength(0);
  });

  test('KEY-CHECK-02 — a posting authority granted onward still refuses a stranger\'s key', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await grantPostingOnward(page);

    await voteWithRefusedKey(page);

    expect(broadcast.calls).toHaveLength(0);
  });

  test('KEY-CHECK-03 — with a grant onward, the account\'s own key reaches the broadcast', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await grantPostingOnward(page);

    await voteOnFirstPost(page);
    await broadcast.waitForCount(1);
  });

  test('KEY-CHECK-04 — the account\'s key typed into the prompt sends the vote once, and the saved one goes', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    const keyPrompt = await voteWithRefusedKey(page);

    await keyPrompt.postingPrivateKeyInput.fill(FIXTURE_POSTING_WIF);
    await keyPrompt.postingPrivateKeySubmitButton.click();

    await broadcast.waitForCount(1);
    expectVoteOperation(broadcast.calls[0], {
      voter: VOTER,
      author: FIRST_POST_AUTHOR,
      permlink: FIRST_POST_PERMLINK,
      weight: FULL_UPVOTE
    });
    await expect(toastRegion(page).getByText('You have successfully upvoted.', { exact: true })).toBeVisible();
    await expect(keyPrompt.enterYourPasswordForm).toHaveCount(0);
    expect(await savedKey(page)).toBeNull();
    expect(broadcast.calls).toHaveLength(1);
  });

  test('KEY-CHECK-05 — the prompt closed is a cancel: nothing is sent and the saved key stays', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    const keyPrompt = await voteWithRefusedKey(page);

    await keyPrompt.postingPrivateKeyCancelButton.click();

    await expect(keyPrompt.enterYourPasswordForm).toHaveCount(0);
    // The vote ended: its button is back in place of the spinner
    await expect(new HomePage(page).firstPostCardUpvoteButtonLocator).toBeVisible();
    await expect(keyPrompt.errorToastContent).toHaveCount(0);
    expect(await savedKey(page)).toBe(JSON.stringify(STRANGER_WIF));
    expect(broadcast.calls).toHaveLength(0);
  });
});
