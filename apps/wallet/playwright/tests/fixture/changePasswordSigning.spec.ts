import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { openBalanceMenuDialog } from '../support/balanceMenu';
import { WALLET_BASE_PATH } from '../support/basePath';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { confirmBroadcastsInBlocks } from '../support/blockConfirmation';
import {
  installBroadcastInterceptor,
  type BroadcastInterceptor,
  type InterceptedBroadcast
} from '../support/broadcastInterceptor';
import { installKeychainStub, keychainCalls } from '../support/keychainStub';
import { LoginForm } from '../support/pages/loginForm';
import { confirmDialog, fillTransfer, transferDialogTexts } from '../support/transferDialog';
import { expectAccountUpdate2Operation } from '../support/walletOperations';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub, storeStubAccountKey } from '../support/walletApiStub';
import { OTHER_ACCOUNT, STUB_KEYS, STUB_MASTER_PASSWORD, stubAccountKeys } from '../support/accountKeys';
import enWallet from '../../../locales/en/common_wallet.json';

/**
 * The Change Password page changes the keys of the signed-in user's own account only, takes the
 * current master password or the owner private key, and before anything is signed says what the
 * session's login method needs updated afterwards. The owner key typed, or derived from the master
 * password typed, signs the change in every kind of session: no wallet is asked, and safe storage
 * only for its password, as it takes the new keys while it is unlocked. That key is kept nowhere,
 * and a session of this browser's own keys goes on signing with the new ones. Keychain is a stub
 * (support/keychainStub.ts) and the API answers come from the stub node, whose STUB_ACCOUNT holds the
 * keys STUB_MASTER_PASSWORD derives (support/accountKeys.ts), until a change is broadcast.
 */

const HYDRATION_TIMEOUT = 30_000;
const PAGE = enWallet.change_password_page;
const KEYCHAIN_FOLLOW_UP = enWallet.account_keys.follow_up.update_wallet.replace('{{wallet}}', 'Hive Keychain');
const SAFE_STORAGE_PASSWORD = 'fixture-password';
const TRANSFER = transferDialogTexts(enWallet);

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(FIXTURE_API_PORT, {
    ...stubAccountKeys(),
    // What hb-auth's sign-in asks the node: the signature satisfies the account, whose key it is
    'database_api.verify_authority': () => ({ valid: true }),
    'account_by_key_api.get_key_references': () => ({ accounts: [[STUB_ACCOUNT]] })
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

/** The address and body of every request the page made, and the addresses of those broadcasting a transaction */
let requests: string[];
let broadcasts: string[];

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
  requests = [];
  broadcasts = [];
  page.on('request', (request) => {
    requests.push(`${request.url()} ${request.postData() ?? ''}`);
    if (request.postData()?.includes('broadcast_transaction')) broadcasts.push(request.url());
  });
});

const signTxCalls = async (page: Page) =>
  (await keychainCalls(page)).filter(({ method }) => method === 'requestSignTx');

/**
 * Fills the form for a change to a generated password, `credential` proving the current keys, and submits it.
 * Resolves with the generated password.
 */
async function submitPasswordChange(page: Page, credential: string): Promise<string> {
  await page.getByLabel(PAGE.current_credential).fill(credential, { timeout: HYDRATION_TIMEOUT });
  await page.getByRole('button', { name: PAGE.click_to_generate_password }).click();
  await page.getByLabel(PAGE.security_notes.confirm_security).check();
  await page.getByRole('button', { name: PAGE.show, exact: true }).click();
  const generated = await page.getByTestId('generated-key-master').innerText();
  await page.getByLabel(PAGE.re_enter_generate_password).fill(generated);
  await page.getByLabel(PAGE.understand_that).check();
  await page.getByLabel(PAGE.i_saved_password).check();
  await page.getByRole('button', { name: PAGE.update_password }).click();
  return generated;
}

const proceedWithChange = (page: Page) =>
  page
    .getByTestId('change-password-confirm-dialog')
    .getByRole('button', { name: PAGE.confirm.proceed })
    .click({ timeout: HYDRATION_TIMEOUT });

/** The page's toasts holding `text`: the notification list's items, not the announcement Radix reads out */
const toastsWith = (page: Page, text: string) => page.getByRole('listitem').filter({ hasText: text });

const transactionOf = ({ params }: InterceptedBroadcast) =>
  (params as { trx: { operations: { value: Record<string, unknown> }[] } }).trx;

/** The public keys `broadcast` is signed with */
async function signatureKeysOf(broadcast: InterceptedBroadcast): Promise<string[]> {
  const { createHiveChain } = await import('@hiveio/wax');
  const chain = await createHiveChain();
  return chain.createTransactionFromJson(JSON.stringify(transactionOf(broadcast))).signatureKeys;
}

/** The key pairs `password` derives for STUB_ACCOUNT */
async function keysOf(password: string) {
  const { createHiveChain } = await import('@hiveio/wax');
  const chain = await createHiveChain();
  const key = (role: 'owner' | 'active' | 'posting' | 'memo') => {
    const { wifPrivateKey, associatedPublicKey } = chain.getPrivateKeyFromPassword(STUB_ACCOUNT, role, password);
    return { wif: wifPrivateKey, publicKey: associatedPublicKey };
  };
  return { owner: key('owner'), active: key('active'), posting: key('posting'), memo: key('memo') };
}

/**
 * Captures the page's broadcasts, has blocks include them, and the stub node answer STUB_ACCOUNT with the keys of
 * its password change once that is broadcast.
 */
async function installChain(page: Page): Promise<BroadcastInterceptor> {
  const intercepted = await installBroadcastInterceptor(page);
  await confirmBroadcastsInBlocks(page);
  await page.route(
    (url) => url.hostname === '127.0.0.1' && url.port === String(FIXTURE_API_PORT),
    async (route) => {
      const request = route.request();
      const body = request.method() === 'POST' ? (request.postDataJSON() as { method?: string }) : null;
      const [change] = intercepted.calls;
      if (!change || body?.method !== 'database_api.find_accounts') return route.fallback();
      const response = await route.fetch();
      const json = (await response.json()) as { result: { accounts: Record<string, unknown>[] } };
      const { owner, active, posting, memo_key } = transactionOf(change).operations[0].value;
      for (const account of json.result.accounts) {
        if (account.name === STUB_ACCOUNT) Object.assign(account, { owner, active, posting, memo_key });
      }
      return route.fulfill({ response, json });
    }
  );
  return intercepted;
}

/** Expects one broadcast: the change to the keys `newPassword` derives, signed with the owner key it replaces */
async function expectChangeSent(intercepted: BroadcastInterceptor, newPassword: string) {
  await intercepted.waitForCount(1, HYDRATION_TIMEOUT);
  expect(intercepted.calls).toHaveLength(1);
  const [change] = intercepted.calls;
  const keys = await keysOf(newPassword);
  const only = ({ publicKey }: { publicKey: string }) => ({
    weight_threshold: 1,
    account_auths: [],
    key_auths: [[publicKey, 1] satisfies [string, number]]
  });
  expectAccountUpdate2Operation(change, {
    account: STUB_ACCOUNT,
    owner: only(keys.owner),
    active: only(keys.active),
    posting: only(keys.posting),
    memo_key: keys.memo.publicKey,
    json_metadata: '',
    posting_json_metadata: '',
    extensions: []
  });
  expect(await signatureKeysOf(change)).toEqual([STUB_KEYS.owner.publicKey]);
}

/** Expects none of `secrets` in a request the page made, nor in what the browser keeps for the site */
async function expectNowhere(page: Page, secrets: string[]) {
  const kept = await page.evaluate(() => JSON.stringify([{ ...window.localStorage }, { ...window.sessionStorage }]));
  for (const secret of secrets) {
    expect(requests.filter((request) => request.includes(secret))).toEqual([]);
    expect(kept).not.toContain(secret);
  }
}

/** Sends a transfer from the account's balances, opened by their tab: a page load would end what the tab remembers */
async function sendTransfer(page: Page) {
  await page.getByTestId('wallet-balances-link').click();
  const dialog = await openBalanceMenuDialog(
    page,
    page.getByTestId('wallet-hive-value').getByRole('button'),
    TRANSFER.menuItem,
    TRANSFER.dialogName
  );
  await fillTransfer(dialog, '');
  await dialog.getByRole('button', { name: TRANSFER.next }).click();
  await confirmDialog(page).getByRole('button', { name: TRANSFER.ok }).click();
}

test.describe('Change Password per viewer and login method', () => {
  test("WALLET-CHANGE-PASSWORD-01 — another account's page asks to sign in as it instead of showing the form", async ({
    page
  }) => {
    await logInAsStubAccount(page, { username: OTHER_ACCOUNT, loginType: 'wif' });
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);

    await expect(page.getByTestId('change-password-sign-in-notice')).toHaveText(
      PAGE.sign_in_notice.replace('{{username}}', STUB_ACCOUNT),
      { timeout: HYDRATION_TIMEOUT }
    );
    await expect(page.getByLabel(PAGE.current_credential)).toHaveCount(0);
    await expect(page.getByRole('button', { name: PAGE.update_password })).toHaveCount(0);
  });

  test('WALLET-CHANGE-PASSWORD-02 — a Keychain session is told to update Keychain before it confirms', async ({
    page
  }) => {
    await installKeychainStub(page, {});
    await logInAsStubAccount(page, { loginType: 'keychain', keyType: 'active' });
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);

    await expect(page.getByTestId('key-change-follow-up')).toHaveText(KEYCHAIN_FOLLOW_UP, {
      timeout: HYDRATION_TIMEOUT
    });
    await submitPasswordChange(page, STUB_MASTER_PASSWORD);

    const confirm = page.getByTestId('change-password-confirm-dialog');
    await expect(confirm).toContainText(KEYCHAIN_FOLLOW_UP, { timeout: HYDRATION_TIMEOUT });
    await expect(confirm).toContainText(PAGE.confirm.keep_both_passwords);
    await expect(confirm.getByRole('button', { name: PAGE.confirm.proceed })).toBeVisible();
    await confirm.getByRole('button', { name: PAGE.confirm.cancel }).click();

    await expect(confirm).toBeHidden();
    expect(await signTxCalls(page)).toEqual([]);
    expect(broadcasts).toEqual([]);
  });

  test('WALLET-CHANGE-PASSWORD-03 — the owner private key proves the current keys as the master password does', async ({
    page
  }) => {
    await installKeychainStub(page, {});
    await logInAsStubAccount(page, { loginType: 'keychain', keyType: 'active' });
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);
    await expect(page.getByLabel(PAGE.current_credential)).toBeVisible({ timeout: HYDRATION_TIMEOUT });

    await submitPasswordChange(page, STUB_KEYS.active.wif);
    await expect(page.getByText(PAGE.errors.not_owner_key)).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await expect(page.getByTestId('change-password-confirm-dialog')).toHaveCount(0);

    await page.getByLabel(PAGE.current_credential).fill(STUB_KEYS.owner.wif);
    await page.getByRole('button', { name: PAGE.update_password }).click();
    const confirm = page.getByTestId('change-password-confirm-dialog');
    await expect(confirm).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await confirm.getByRole('button', { name: PAGE.confirm.cancel }).click();

    expect(await signTxCalls(page)).toEqual([]);
    expect(broadcasts).toEqual([]);
  });

  test('WALLET-CHANGE-PASSWORD-04 — each generation gives a new master password made of P and a WIF private key', async ({
    page
  }) => {
    const failedChunks: string[] = [];
    page.on('requestfailed', (request) => failedChunks.push(request.url()));
    page.on('response', (response) => {
      if (response.status() >= 400) failedChunks.push(`${response.status()} ${response.url()}`);
    });
    await installKeychainStub(page, {});
    await logInAsStubAccount(page, { loginType: 'keychain', keyType: 'active' });

    const generated: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);
      // wax loads the brain key word list in a chunk of its own when the first key is suggested.
      await page.getByRole('button', { name: PAGE.click_to_generate_password }).click({ timeout: HYDRATION_TIMEOUT });
      await page.getByLabel(PAGE.security_notes.confirm_security).check();
      await page.getByRole('button', { name: PAGE.show, exact: true }).click();
      generated.push(await page.getByTestId('generated-key-master').innerText());
    }

    for (const password of generated) expect(password).toMatch(/^P5[1-9A-HJ-NP-Za-km-z]{50}$/);
    expect(generated[0]).not.toEqual(generated[1]);
    expect(failedChunks.filter((url) => url.includes('/_next/static/'))).toEqual([]);
  });

  for (const { id, keyType, entered, credential } of [
    { id: '05', keyType: 'active', entered: 'master password', credential: STUB_MASTER_PASSWORD },
    { id: '06', keyType: 'posting', entered: 'owner key', credential: STUB_KEYS.owner.wif }
  ] as const) {
    test(`WALLET-CHANGE-PASSWORD-${id} — the ${entered} typed signs it in a session of the saved ${keyType} key, whose new one signs on`, async ({
      page
    }) => {
      const intercepted = await installChain(page);
      await logInAsStubAccount(page, { loginType: 'wif', keyType });
      await storeStubAccountKey(page, keyType, STUB_KEYS[keyType].wif);
      await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);

      const newPassword = await submitPasswordChange(page, credential);
      await proceedWithChange(page);
      await expectChangeSent(intercepted, newPassword);
      await expect(toastsWith(page, PAGE.success.title)).toContainText(PAGE.success.description, {
        timeout: HYDRATION_TIMEOUT
      });

      const newKeys = await keysOf(newPassword);
      await expectNowhere(page, [
        STUB_MASTER_PASSWORD,
        STUB_KEYS.owner.wif,
        STUB_KEYS[keyType].wif,
        newPassword,
        newKeys.owner.wif,
        newKeys[keyType].wif
      ]);
      if (keyType !== 'active') return;
      await sendTransfer(page);
      await intercepted.waitForCount(2, HYDRATION_TIMEOUT);
      expect(await signatureKeysOf(intercepted.calls[1])).toEqual([newKeys.active.publicKey]);
    });
  }

  test('WALLET-CHANGE-PASSWORD-07 — a Keychain session signs it with the owner key, not asking Keychain', async ({
    page
  }) => {
    const intercepted = await installChain(page);
    await installKeychainStub(page, {});
    await logInAsStubAccount(page, { loginType: 'keychain', keyType: 'active' });
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);

    const newPassword = await submitPasswordChange(page, STUB_MASTER_PASSWORD);
    await proceedWithChange(page);
    await expectChangeSent(intercepted, newPassword);
    await expect(toastsWith(page, PAGE.success.title)).toContainText(KEYCHAIN_FOLLOW_UP, {
      timeout: HYDRATION_TIMEOUT
    });
    expect(await keychainCalls(page)).toEqual([]);
    await expectNowhere(page, [STUB_MASTER_PASSWORD, STUB_KEYS.owner.wif, newPassword]);
  });

  test('WALLET-CHANGE-PASSWORD-08 — safe storage needs its password alone, signs nothing without it and keeps the new key', async ({
    page,
    context
  }) => {
    // hb-auth then runs in a dedicated worker, which a page load ends: the stored key is locked again
    await context.addInitScript(() => {
      Reflect.deleteProperty(globalThis, 'SharedWorker');
    });
    const intercepted = await installChain(page);
    const loginForm = new LoginForm(page);
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);
    await expect(async () => {
      await page.getByRole('button', { name: 'Login', exact: true }).click();
      await expect(loginForm.loginDialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: HYDRATION_TIMEOUT });
    await loginForm.usernameInput.fill(STUB_ACCOUNT, { timeout: HYDRATION_TIMEOUT });
    await loginForm.passwordInput.fill(SAFE_STORAGE_PASSWORD);
    await loginForm.wifInput.fill(STUB_KEYS.active.wif);
    await loginForm.saveSignInButton.click();
    await expect(loginForm.loginDialog).toHaveCount(0, { timeout: HYDRATION_TIMEOUT });

    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);
    const newPassword = await submitPasswordChange(page, STUB_MASTER_PASSWORD);
    await proceedWithChange(page);
    await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await loginForm.passwordToUnlockKeyCancelButton.click();
    await expect(loginForm.enterYourPasswordForm).toHaveCount(0);
    expect(intercepted.calls).toEqual([]);

    // The form is left as it was filled
    await page.getByRole('button', { name: PAGE.update_password }).click();
    await proceedWithChange(page);
    await loginForm.passwordToUnlockKeyInput.fill(SAFE_STORAGE_PASSWORD, { timeout: HYDRATION_TIMEOUT });
    await loginForm.passwordToUnlockKeySubmitButton.click();
    await expectChangeSent(intercepted, newPassword);
    await expect(toastsWith(page, PAGE.success.title)).toContainText(PAGE.success.description, {
      timeout: HYDRATION_TIMEOUT
    });
    await expect(toastsWith(page, enWallet.account_keys.follow_up.safe_storage_not_replaced)).toHaveCount(0);
    await expectNowhere(page, [STUB_MASTER_PASSWORD, STUB_KEYS.owner.wif, newPassword]);

    await sendTransfer(page);
    await intercepted.waitForCount(2, HYDRATION_TIMEOUT);
    expect(await signatureKeysOf(intercepted.calls[1])).toEqual([(await keysOf(newPassword)).active.publicKey]);
  });
});
