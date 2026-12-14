import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { installKeychainStub, keychainCalls } from '../support/keychainStub';
import {
  ENCRYPTED_MEMO,
  ENCRYPTED_MEMO_SHAPE,
  RECIPIENT_MEMO_PUBLIC_KEY,
  SENDER_MEMO_WIF
} from '../support/memoKeys';
import {
  captureBroadcastMemos,
  confirmDialog,
  fillTransfer,
  openTransferDialog
} from '../support/transferDialog';
import {
  STUB_ACCOUNT,
  STUB_FOLLOWED,
  fullAccount,
  logInAsStubAccount,
  startWalletApiStub
} from '../support/walletApiStub';

/**
 * A transfer memo starting with `#` is encrypted for the recipient before it is broadcast, with the
 * MEMO private key or with Keychain, and never goes on the wire in clear; the memo secret guard
 * checks the plaintext first. The user signs with a stubbed Keychain (support/keychainStub.ts), and
 * the stub node (support/walletApiStub.ts) accepts the broadcast, whose memo the specs read.
 */

const WIF = '5JRaypasxMx1L97ZUX7YuC5Psb5EAbF821kkAGtBj7xCJFQcbLg';
const MEMO = '#hello';
/** A memo key of another account: what a dishonest or broken API node could answer for the recipient. */
const OTHER_MEMO_PUBLIC_KEY = 'STM62zRP1wB3gkWjGm1Wg4C3eLa9UGYPiMhSQycRAySAUtdyTmRda';
const MEMO_KEY_MISMATCH = 'the selected API node reported a different memo key for the recipient';
const MEMO_KEY_UNAVAILABLE = "this site's server could not confirm the recipient's memo key";

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(FIXTURE_API_PORT, {
    'database_api.find_accounts': ({ accounts = [] }) => ({
      accounts: accounts.map((name) => fullAccount({ name, memo_key: RECIPIENT_MEMO_PUBLIC_KEY }))
    }),
    'database_api.verify_authority': () => ({ valid: true }),
    'network_broadcast_api.broadcast_transaction': () => ({})
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

let broadcastMemos: string[];

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
  broadcastMemos = captureBroadcastMemos(page);
});

const encryptDialog = (page: Page) => page.getByRole('dialog', { name: 'Encrypt MEMO message' });

/** Opens the transfer dialog as STUB_ACCOUNT logged in with the stubbed Keychain, and asks to send `memo`. */
const submitTransfer = async (page: Page, memo: string, encodeMessage?: string) => {
  await logInAsStubAccount(page, { loginType: 'keychain' });
  await installKeychainStub(page, { encodeMessage });
  const dialog = await openTransferDialog(page);
  await fillTransfer(dialog, memo);
  await expect(dialog).toContainText('This memo will be encrypted');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(encryptDialog(page)).toBeVisible();
  expect(broadcastMemos, 'nothing is broadcast before the memo is encrypted').toEqual([]);
};

/**
 * Makes the browser's API node answer OTHER_MEMO_PUBLIC_KEY as the recipient's memo key. Only the
 * page's requests are rewritten: the wallet's server reads the stub node as it is.
 */
const answerOtherMemoKeyInBrowser = (page: Page) =>
  page.route(`http://127.0.0.1:${FIXTURE_API_PORT}/**`, async (route) => {
    const body = route.request().postData() ?? '';
    if (!body.includes('database_api.find_accounts') || !body.includes(STUB_FOLLOWED)) return route.fallback();
    const response = await route.fetch();
    const answer = await response.json();
    for (const account of answer.result.accounts) account.memo_key = OTHER_MEMO_PUBLIC_KEY;
    await route.fulfill({ response, json: answer });
  });

/** Cancels the encrypt dialog and checks the transfer's memo still holds its plaintext, unsent. */
const expectMemoKeptUnencrypted = async (page: Page) => {
  await encryptDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(encryptDialog(page)).toBeHidden();
  const transfer = page.getByRole('dialog', { name: 'Transfer To Account', exact: true });
  await expect(transfer.getByPlaceholder('Memo')).toHaveValue(MEMO);
  expect(broadcastMemos).toEqual([]);
};

const confirmAndBroadcast = async (page: Page) => {
  await expect(confirmDialog(page)).toBeVisible();
  await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => broadcastMemos.length).toBe(1);
};

test.describe('Transfer memo encryption', () => {
  test('WALLET-MEMO-ENC-01 — a # memo encrypted with the MEMO private key is broadcast as ciphertext', async ({
    page
  }) => {
    await submitTransfer(page, MEMO);

    await encryptDialog(page).getByLabel('MEMO private key').fill(SENDER_MEMO_WIF);
    await encryptDialog(page).getByRole('button', { name: 'Encrypt with private key' }).click();
    await confirmAndBroadcast(page);

    const [memo] = broadcastMemos;
    expect(memo).toMatch(ENCRYPTED_MEMO_SHAPE);
    expect(memo).not.toContain('hello');
  });

  test('WALLET-MEMO-ENC-02 — a # memo encrypted with Keychain is broadcast as the ciphertext Keychain made', async ({
    page
  }) => {
    await submitTransfer(page, MEMO, ENCRYPTED_MEMO);

    await encryptDialog(page).getByRole('button', { name: 'Encrypt with Keychain' }).click();
    await confirmAndBroadcast(page);

    expect(broadcastMemos).toEqual([ENCRYPTED_MEMO]);
    const encodeCalls = (await keychainCalls(page)).filter(({ method }) => method === 'requestEncodeMessage');
    expect(encodeCalls.map(({ args }) => args)).toEqual([[STUB_ACCOUNT, STUB_FOLLOWED, MEMO, 'Memo']]);
  });

  test('WALLET-MEMO-ENC-03 — a # memo holding a private key is blocked by the secret guard before any encryption', async ({
    page
  }) => {
    await logInAsStubAccount(page, { loginType: 'keychain' });
    await installKeychainStub(page, { encodeMessage: ENCRYPTED_MEMO });
    const dialog = await openTransferDialog(page);
    await fillTransfer(dialog, `#${WIF}`);

    const warning = dialog.getByTestId('memo-secret-warning');
    const next = dialog.getByRole('button', { name: 'Next' });
    await expect(warning).toContainText('looks like a private key');
    await expect(next).toBeDisabled();
    await expect(encryptDialog(page)).toBeHidden();

    await warning.getByText('I understand this memo is public').click();
    await next.click();
    await expect(encryptDialog(page), 'encryption is offered only once the guard passed').toBeVisible();
    await expect(confirmDialog(page)).toBeHidden();
    expect(await keychainCalls(page)).toEqual([]);
    expect(broadcastMemos).toEqual([]);
  });

  test('WALLET-MEMO-ENC-04 — a memo of only the # marker is refused until it has text after #', async ({ page }) => {
    await logInAsStubAccount(page, { loginType: 'keychain' });
    await installKeychainStub(page, { encodeMessage: ENCRYPTED_MEMO });
    const dialog = await openTransferDialog(page);
    const memoInput = dialog.getByPlaceholder('Memo');
    const next = dialog.getByRole('button', { name: 'Next' });
    const error = dialog.getByText('An encrypted memo needs text after #.');

    for (const markerOnly of ['#', '#   ']) {
      await fillTransfer(dialog, markerOnly);
      await expect(error).toBeVisible();
      await expect(memoInput).toHaveAttribute('aria-invalid', 'true');
      await expect(next).toBeDisabled();
    }

    await memoInput.fill('');
    await expect(error).toBeHidden();
    await expect(next).toBeEnabled();

    await memoInput.fill(MEMO);
    await expect(error).toBeHidden();
    await next.click();
    await expect(encryptDialog(page)).toBeVisible();
    expect(broadcastMemos).toEqual([]);
  });

  test("WALLET-MEMO-ENC-05 — nothing is encrypted when the browser's API node answers another memo key than the server", async ({
    page
  }) => {
    await answerOtherMemoKeyInBrowser(page);
    await submitTransfer(page, MEMO, ENCRYPTED_MEMO);

    await encryptDialog(page).getByRole('button', { name: 'Encrypt with Keychain' }).click();
    await expect(encryptDialog(page)).toContainText(MEMO_KEY_MISMATCH);
    await encryptDialog(page).getByLabel('MEMO private key').fill(SENDER_MEMO_WIF);
    await encryptDialog(page).getByRole('button', { name: 'Encrypt with private key' }).click();
    await expect(encryptDialog(page)).toContainText(MEMO_KEY_MISMATCH);

    expect((await keychainCalls(page)).filter(({ method }) => method === 'requestEncodeMessage')).toEqual([]);
    await expectMemoKeptUnencrypted(page);
  });

  test("WALLET-MEMO-ENC-06 — nothing is encrypted while the wallet's server cannot read the recipient's memo key", async ({
    page
  }) => {
    await page.route('**/api/memo-key?*', (route) => route.fulfill({ status: 503, json: { error: { message: 'down' } } }));
    await submitTransfer(page, MEMO, ENCRYPTED_MEMO);

    await encryptDialog(page).getByRole('button', { name: 'Encrypt with Keychain' }).click();
    await expect(encryptDialog(page)).toContainText(MEMO_KEY_UNAVAILABLE);

    expect((await keychainCalls(page)).filter(({ method }) => method === 'requestEncodeMessage')).toEqual([]);
    await expectMemoKeptUnencrypted(page);
  });

  test('WALLET-MEMO-ENC-07 — an encrypted memo closed unsent leaves no plaintext in localStorage, and signing out no kept value', async ({
    page
  }) => {
    const secretMemo = '#my exchange deposit secret';
    await submitTransfer(page, secretMemo, ENCRYPTED_MEMO);
    await encryptDialog(page).getByRole('button', { name: 'Encrypt with Keychain' }).click();
    await expect(confirmDialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirmDialog(page)).toBeHidden();
    const transfer = page.getByRole('dialog', { name: 'Transfer To Account', exact: true });
    if (await transfer.isVisible()) await page.keyboard.press('Escape');
    await expect(transfer).toBeHidden();
    expect(broadcastMemos).toEqual([]);

    const storedValues = () => page.evaluate(() => Object.entries({ ...window.localStorage }));
    expect(JSON.stringify(await storedValues())).not.toContain('deposit secret');

    await page.getByTestId('profile-avatar-button').click();
    await page.getByRole('menu').getByText('Logout', { exact: true }).click();
    // Signed out, the header's Login button shows, and the transfers page may render its own beside it
    await expect(page.getByRole('button', { name: 'Login', exact: true }).first()).toBeVisible({ timeout: 30_000 });
    const afterSignOut = await storedValues();
    expect(JSON.stringify(afterSignOut)).not.toContain('deposit secret');
    const keptForAccount = afterSignOut.filter(
      ([key, value]) => key.startsWith('retry-values-') && value.includes(`"${STUB_ACCOUNT}/`)
    );
    expect(keptForAccount).toEqual([]);
  });
});
