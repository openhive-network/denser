import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { installBroadcastInterceptor, type BroadcastInterceptor } from '../support/broadcastInterceptor';
import { expectUpdateProposalVotesOperation } from '../support/walletOperations';
import { installPeakVaultStub, peakVaultCalls } from '../support/peakVaultStub';
import {
  STUB_ACCOUNT,
  logInAsStubAccount,
  startWalletApiStub,
  storeStubAccountKey,
  stubProposalStatus,
  stubProposalVotes
} from '../support/walletApiStub';

/**
 * Voting for a proposal, and removing that vote, from the proposals page signs and broadcasts one
 * `update_proposal_votes_operation` for the proposal. Reads come from the stub node
 * (support/walletApiStub.ts), with its one proposal, STUB_PROPOSAL_ID, voted for by STUB_ACCOUNT
 * in the removal cases; the broadcast and `verify_authority` are answered by the interceptor, so
 * the key signing it belongs to no account.
 */

const HYDRATION_TIMEOUT = 30_000;
const ATTEMPT_TIMEOUT = 2000;

/** Randomly generated, of no account. */
const ACTIVE_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';

/** The id of walletApiStub.ts's proposal, as wax's API JSON writes an int64. */
const STUB_PROPOSAL_ID = '7';

/** The class the vote icon has while STUB_ACCOUNT's vote for the proposal stands. */
const VOTED_CLASS = /(^|\s)bg-red-500!(\s|$)/;

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

/**
 * Runs the stub node for the specs of the enclosing describe, with STUB_ACCOUNT's vote `voted` and
 * the proposal's `status`.
 */
const useStubWithVote = (voted: boolean, status = 'active') => {
  let stub: Server;
  test.beforeAll(async () => {
    stub = await startWalletApiStub(undefined, { ...stubProposalVotes(voted), ...stubProposalStatus(status) });
  });
  test.afterAll(async () => {
    await new Promise((resolve) => stub.close(resolve));
  });
};

/**
 * Opens the proposals page logged in as STUB_ACCOUNT, with its active key stored unless
 * `storeKey` is false (then signing asks for it), once the vote icon shows whether it `voted`.
 * `loginType` 'peakvault' signs with the Peak Vault stub, installed here.
 */
const openProposalsPage = async (
  page: Page,
  { storeKey, voted, loginType = 'wif' }: { storeKey: boolean; voted: boolean; loginType?: 'wif' | 'peakvault' }
) => {
  const broadcasts = await installBroadcastInterceptor(page);
  if (loginType === 'peakvault') await installPeakVaultStub(page);
  await logInAsStubAccount(page, { loginType, keyType: 'active' });
  if (storeKey) await storeStubAccountKey(page, 'active', ACTIVE_WIF);
  await page.goto(`${WALLET_BASE_PATH}/proposals`);
  // Until then the vote icon is the logged-out one, which opens the login dialog.
  await expect(page.getByTestId('profile-avatar-button')).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  const icon = page.getByTestId('voting-button-icon');
  await (voted ? expect(icon).toHaveClass(VOTED_CLASS) : expect(icon).not.toHaveClass(VOTED_CLASS));
  return broadcasts;
};

/** Clicks the proposal's vote icon; resolves once the vote is pending (the icon is a spinner then). */
const toggleVote = (page: Page) => {
  const proposal = page.getByTestId('proposal-list-item');
  return expect(async () => {
    await proposal.getByTestId('voting-button-icon').click({ timeout: ATTEMPT_TIMEOUT });
    await expect(proposal.locator('.animate-spin')).toBeVisible({ timeout: ATTEMPT_TIMEOUT });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
};

/** The prompt for the active key that signing opens when no key is stored. */
const activeKeyPrompt = (page: Page) => page.getByPlaceholder('Active key or master password');

/**
 * Checks the ended proposal's vote control is a disabled toggle named for the proposal whose
 * tooltip says it ended, and that clicking it asks for no key and broadcasts nothing.
 */
const expectEndedVoteControl = async (page: Page, broadcasts: BroadcastInterceptor) => {
  const button = page.getByRole('button', { name: `Vote for proposal #${STUB_PROPOSAL_ID}`, exact: true });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAccessibleDescription('Proposal ended');

  const control = page.getByTestId('proposal-vote-ended');
  await expect(async () => {
    await page.mouse.move(0, 0);
    await control.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Proposal ended', { timeout: ATTEMPT_TIMEOUT });
  }).toPass({ timeout: HYDRATION_TIMEOUT });

  await control.click();

  await expect(page.getByTestId('proposal-list-item').locator('.animate-spin')).toHaveCount(0);
  await expect(activeKeyPrompt(page)).toBeHidden();
  expect(broadcasts.calls).toHaveLength(0);
};

/**
 * Checks Peak Vault was asked once to sign the vote with the active key, given the proposal id as
 * a string: its schema rejects the number wax's legacy JSON writes for an int64.
 */
const expectPeakVaultSignedVote = async (page: Page, approve: boolean) => {
  const signTxCalls = (await peakVaultCalls(page)).filter(({ method }) => method === 'requestSignTx');
  expect(signTxCalls).toHaveLength(1);
  const [account, transaction, role] = signTxCalls[0].args;
  expect(account).toBe(STUB_ACCOUNT);
  expect(role).toBe('active');
  expect(transaction).toMatchObject({
    operations: [
      ['update_proposal_votes', { voter: STUB_ACCOUNT, proposal_ids: [STUB_PROPOSAL_ID], approve, extensions: [] }]
    ]
  });
};

/** Dismisses the prompt for the active key that signing opens; resolves once the vote has given up. */
const declineKeyPrompt = async (page: Page) => {
  const keyInput = activeKeyPrompt(page);
  await expect(keyInput).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(keyInput).toBeHidden();
  await expect(page.getByTestId('voting-button-icon')).toBeVisible();
};

test.describe('Proposal vote broadcast: voting', () => {
  useStubWithVote(false);

  test('WALLET-TX-PROPOSAL-VOTE-01 — voting for a proposal broadcasts the voter, the proposal id and approve true', async ({
    page
  }) => {
    const broadcasts = await openProposalsPage(page, { storeKey: true, voted: false });

    await toggleVote(page);

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectUpdateProposalVotesOperation(broadcasts.calls[0], {
      voter: STUB_ACCOUNT,
      proposal_ids: [STUB_PROPOSAL_ID],
      approve: true,
      extensions: []
    });
  });

  test('WALLET-TX-PROPOSAL-VOTE-03 — the vote control is a named toggle button that Enter votes with and keeps focus', async ({
    page
  }) => {
    const broadcasts = await openProposalsPage(page, { storeKey: true, voted: false });

    const button = page.getByRole('button', { name: `Vote for proposal #${STUB_PROPOSAL_ID}`, exact: true });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(async () => {
      await button.focus({ timeout: ATTEMPT_TIMEOUT });
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('proposal-list-item').locator('.animate-spin')).toBeVisible({
        timeout: ATTEMPT_TIMEOUT
      });
    }).toPass({ timeout: HYDRATION_TIMEOUT });

    await broadcasts.waitForCount(1);
    expectUpdateProposalVotesOperation(broadcasts.calls[0], {
      voter: STUB_ACCOUNT,
      proposal_ids: [STUB_PROPOSAL_ID],
      approve: true,
      extensions: []
    });
    await expect(button).toHaveAttribute('aria-busy', 'false');
    await expect(button).toBeFocused();
  });

  test('WALLET-TX-PROPOSAL-VOTE-04 — Peak Vault signs a vote with the proposal id as a string, and the vote broadcasts', async ({
    page
  }) => {
    const broadcasts = await openProposalsPage(page, { storeKey: false, voted: false, loginType: 'peakvault' });

    await toggleVote(page);

    await broadcasts.waitForCount(1);
    await expectPeakVaultSignedVote(page, true);
    expectUpdateProposalVotesOperation(broadcasts.calls[0], {
      voter: STUB_ACCOUNT,
      proposal_ids: [STUB_PROPOSAL_ID],
      approve: true,
      extensions: []
    });
  });

  test('WALLET-TX-PROPOSAL-VOTE-02 — declining to give the active key for a vote broadcasts nothing', async ({
    page
  }) => {
    const broadcasts = await openProposalsPage(page, { storeKey: false, voted: false });

    await toggleVote(page);
    await declineKeyPrompt(page);

    await expect(page.getByTestId('voting-button-icon')).not.toHaveClass(VOTED_CLASS);
    expect(broadcasts.calls).toHaveLength(0);
  });
});

test.describe('Proposal vote broadcast: removing the vote', () => {
  useStubWithVote(true);

  test('WALLET-TX-PROPOSAL-UNVOTE-01 — removing a proposal vote broadcasts the voter, the proposal id and approve false', async ({
    page
  }) => {
    const broadcasts = await openProposalsPage(page, { storeKey: true, voted: true });

    await toggleVote(page);

    await broadcasts.waitForCount(1);
    expect(broadcasts.calls).toHaveLength(1);
    expectUpdateProposalVotesOperation(broadcasts.calls[0], {
      voter: STUB_ACCOUNT,
      proposal_ids: [STUB_PROPOSAL_ID],
      approve: false,
      extensions: []
    });
  });

  test('WALLET-TX-PROPOSAL-UNVOTE-04 — Peak Vault signs a vote removal with the proposal id as a string, and it broadcasts', async ({
    page
  }) => {
    const broadcasts = await openProposalsPage(page, { storeKey: false, voted: true, loginType: 'peakvault' });

    await toggleVote(page);

    await broadcasts.waitForCount(1);
    await expectPeakVaultSignedVote(page, false);
    expectUpdateProposalVotesOperation(broadcasts.calls[0], {
      voter: STUB_ACCOUNT,
      proposal_ids: [STUB_PROPOSAL_ID],
      approve: false,
      extensions: []
    });
  });

  test('WALLET-TX-PROPOSAL-UNVOTE-03 — the vote control of a voted proposal is named for removing the vote and reports its pressed state', async ({
    page
  }) => {
    await openProposalsPage(page, { storeKey: true, voted: true });

    await expect(
      page.getByRole('button', { name: `Remove your vote for proposal #${STUB_PROPOSAL_ID}`, exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: `Vote for proposal #${STUB_PROPOSAL_ID}`, exact: true })).toHaveCount(0);
  });

  test('WALLET-TX-PROPOSAL-UNVOTE-02 — declining to give the active key for a vote removal broadcasts nothing', async ({
    page
  }) => {
    const broadcasts = await openProposalsPage(page, { storeKey: false, voted: true });

    await toggleVote(page);
    await declineKeyPrompt(page);

    await expect(page.getByTestId('voting-button-icon')).toHaveClass(VOTED_CLASS);
    expect(broadcasts.calls).toHaveLength(0);
  });
});

test.describe('Proposal vote broadcast: an expired proposal', () => {
  test.describe('not voted for', () => {
    useStubWithVote(false, 'expired');

    test('WALLET-TX-PROPOSAL-EXPIRED-01 — the vote control of an expired proposal is disabled, says it ended and broadcasts nothing', async ({
      page
    }) => {
      // No stored key: a vote that got through would ask for one.
      const broadcasts = await openProposalsPage(page, { storeKey: false, voted: false });

      await expectEndedVoteControl(page, broadcasts);
      await expect(
        page.getByRole('button', { name: `Vote for proposal #${STUB_PROPOSAL_ID}`, exact: true })
      ).toHaveAttribute('aria-pressed', 'false');
    });
  });

  test.describe('voted for', () => {
    useStubWithVote(true, 'expired');

    test('WALLET-TX-PROPOSAL-EXPIRED-02 — an expired proposal the user voted for still shows the vote, disabled', async ({
      page
    }) => {
      const broadcasts = await openProposalsPage(page, { storeKey: true, voted: true });

      await expectEndedVoteControl(page, broadcasts);
      await expect(
        page.getByRole('button', { name: `Vote for proposal #${STUB_PROPOSAL_ID}`, exact: true })
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('voting-button-icon')).toHaveClass(VOTED_CLASS);
    });
  });
});
