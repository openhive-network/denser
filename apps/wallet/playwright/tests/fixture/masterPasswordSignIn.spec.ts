import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { STUB_KEYS, STUB_MASTER_PASSWORD, stubAccountKeys } from '../support/accountKeys';
import { openBalanceMenuDialog } from '../support/balanceMenu';
import { WALLET_BASE_PATH } from '../support/basePath';
import { installBroadcastInterceptor, type BroadcastInterceptor } from '../support/broadcastInterceptor';
import { LoginForm } from '../support/pages/loginForm';
import { expectTransferOperation, naiAsset } from '../support/walletOperations';
import {
  STUB_ACCOUNT,
  STUB_FOLLOWED,
  logInAsStubAccount,
  startWalletApiStub,
  storeStubAccountKey
} from '../support/walletApiStub';

/**
 * The wallet takes the account's master password wherever it asks for the active key, as Condenser's
 * wallet does: in the safe-storage sign-in, in the key dialog of a sign-in and of an operation, and in
 * the prompt adding the key to safe storage. The page derives the active key, the only thing that
 * signs and is kept; the password is neither stored nor sent. Other text is refused in place, and no
 * node is asked about the key it derives. The posting key's field takes no master password, and none is
 * taken as the new safe storage password. The stub node (support/walletApiStub.ts) gives the account
 * the keys STUB_MASTER_PASSWORD derives.
 */

const HYDRATION_TIMEOUT = 30_000;
const SAFE_STORAGE_PASSWORD = 'fixture-password';
const WRONG_PASSWORD = 'P5notTheMasterPasswordOfTheStub';
const FIELD = 'Active key or master password';
const NEITHER_ERROR = 'This is neither your active private key nor your master password.';
const MASTER_PASSWORD_ERROR = 'This is your master password. Choose a different password.';

/** What the stub node was asked about keys, by the page or by safe storage's worker */
let keyQuestions: string[];
let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(undefined, {
    ...stubAccountKeys(),
    // What hb-auth's sign-in asks the node: the signature satisfies the account, whose key it is
    'database_api.verify_authority': () => {
      keyQuestions.push('verify_authority');
      return { valid: true };
    },
    'account_by_key_api.get_key_references': () => {
      keyQuestions.push('get_key_references');
      return { accounts: [[STUB_ACCOUNT]] };
    }
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

/** The address and body of every request the page made */
let requests: string[];

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context }) => {
  keyQuestions = [];
  requests = [];
  context.on('request', (request) => requests.push(`${request.url()} ${request.postData() ?? ''}`));
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

const ownTransfersPage = `${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`;

/** Expects `password` in no request the page made, nor in what the browser keeps for the site */
async function expectNowhere(page: Page, password: string) {
  expect(requests.filter((request) => request.includes(password))).toEqual([]);
  const kept = await page.evaluate(() => JSON.stringify([{ ...window.localStorage }, { ...window.sessionStorage }]));
  expect(kept).not.toContain(password);
}

async function openLoginDialog(page: Page): Promise<LoginForm> {
  const loginForm = new LoginForm(page);
  await page.goto(ownTransfersPage);
  await expect(async () => {
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(loginForm.loginDialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
  await expect(loginForm.wifInput).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  return loginForm;
}

/** Opens the dialog asking for the key a sign-in without safe storage signs with */
async function openKeyDialog(page: Page): Promise<LoginForm> {
  const loginForm = await openLoginDialog(page);
  await loginForm.otherSignInOptionsButton.click();
  await loginForm.otherSignInOptionsUsernameInput.fill(STUB_ACCOUNT);
  await loginForm.signInWithWifButton.click();
  await expect(loginForm.headerEnterYourKey).toBeVisible({ timeout: HYDRATION_TIMEOUT });
  return loginForm;
}

/** Submits a transfer of 1 HIVE to STUB_FOLLOWED from the account's own page */
async function submitTransfer(page: Page) {
  const dialog = await openBalanceMenuDialog(
    page,
    page.getByTestId('wallet-hive-value').getByRole('button'),
    'Transfer',
    'Transfer To Account'
  );
  await dialog.locator('input[cmdk-input]').fill('stub-f');
  await dialog.getByRole('option', { name: `${STUB_FOLLOWED} (Following)` }).click();
  await dialog.getByPlaceholder('Amount').fill('1');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('dialog', { name: 'Confirm Transfer To Account' }).getByRole('button', { name: 'OK' }).click();
}

async function expectTransferSent(broadcasts: BroadcastInterceptor) {
  await broadcasts.waitForCount(1);
  expect(broadcasts.calls).toHaveLength(1);
  expectTransferOperation(broadcasts.calls[0], {
    from: STUB_ACCOUNT,
    to: STUB_FOLLOWED,
    amount: naiAsset('1.000 HIVE'),
    memo: ''
  });
}

test.describe('The master password where the wallet asks for the active key', () => {
  test('WALLET-MASTER-PASSWORD-01 — safe storage keeps the key it derives, which then signs unasked', async ({ page }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const loginForm = await openLoginDialog(page);
    await expect(loginForm.wifInput).toHaveAttribute('placeholder', FIELD);
    await loginForm.usernameInput.fill(STUB_ACCOUNT);
    await loginForm.wifInput.fill(STUB_MASTER_PASSWORD);
    await loginForm.passwordInput.fill(SAFE_STORAGE_PASSWORD);
    await loginForm.saveSignInButton.click();
    await expect(loginForm.loginDialog).toHaveCount(0, { timeout: HYDRATION_TIMEOUT });

    await submitTransfer(page);
    await expectTransferSent(broadcasts);
    await expect(loginForm.headerEnterYourKey).toHaveCount(0);
    await expectNowhere(page, STUB_MASTER_PASSWORD);
  });

  test('WALLET-MASTER-PASSWORD-02 — other text is refused as its field is left and on submit, asking no node about it', async ({
    page
  }) => {
    const loginForm = await openLoginDialog(page);
    await loginForm.usernameInput.fill(STUB_ACCOUNT);
    await loginForm.passwordInput.fill(SAFE_STORAGE_PASSWORD);
    await loginForm.wifInput.fill(WRONG_PASSWORD);
    await page.keyboard.press('Tab');
    await expect(loginForm.wifInputErrorMessage).toHaveText(NEITHER_ERROR, { timeout: HYDRATION_TIMEOUT });
    await expect(loginForm.saveSignInButton).toBeDisabled();

    // Submitted from the field, before it is left
    await loginForm.wifInput.fill(`${WRONG_PASSWORD}2`);
    await expect(loginForm.wifInputErrorMessage).toHaveCount(0);
    await expect(loginForm.saveSignInButton).toBeEnabled();
    await page.keyboard.press('Enter');
    await expect(loginForm.wifInputErrorMessage).toHaveText(NEITHER_ERROR);
    await expect(loginForm.wifInput).toHaveValue(`${WRONG_PASSWORD}2`);
    await expect(loginForm.loginDialog).toBeVisible();

    expect(keyQuestions).toEqual([]);
    await expectNowhere(page, WRONG_PASSWORD);
  });

  test('WALLET-MASTER-PASSWORD-03 — the key dialog of a sign-in takes it, and refuses other text in place', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    const loginForm = await openKeyDialog(page);
    await expect(loginForm.postingPrivateKeyInput).toHaveAttribute('placeholder', FIELD);
    await loginForm.postingPrivateKeyInput.fill(WRONG_PASSWORD);
    await loginForm.postingPrivateKeySubmitButton.click();
    await expect(loginForm.passwordErrorMessageEnterYourWifKey).toHaveText(NEITHER_ERROR);
    await expect(loginForm.postingPrivateKeyInput).toHaveValue(WRONG_PASSWORD);

    await loginForm.rememberKeyForTabCheckbox.check();
    await loginForm.postingPrivateKeyInput.fill(STUB_MASTER_PASSWORD);
    await loginForm.postingPrivateKeySubmitButton.click();
    await expect(loginForm.loginDialog).toHaveCount(0, { timeout: HYDRATION_TIMEOUT });

    await submitTransfer(page);
    await expectTransferSent(broadcasts);
    await expect(loginForm.headerEnterYourKey).toHaveCount(0);
    await expectNowhere(page, STUB_MASTER_PASSWORD);
    await expectNowhere(page, WRONG_PASSWORD);
  });

  test('WALLET-MASTER-PASSWORD-04 — an operation of a posting session asking for the active key takes it', async ({ page }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', STUB_KEYS.posting.wif);
    await page.goto(ownTransfersPage);
    await submitTransfer(page);

    const { headerEnterYourKey, postingPrivateKeyInput, postingPrivateKeySubmitButton } = new LoginForm(page);
    await expect(headerEnterYourKey).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await postingPrivateKeyInput.fill(STUB_MASTER_PASSWORD);
    await postingPrivateKeySubmitButton.click();
    await expectTransferSent(broadcasts);
    await expect(headerEnterYourKey).toHaveCount(0);
    await expectNowhere(page, STUB_MASTER_PASSWORD);
  });

  test('WALLET-MASTER-PASSWORD-05 — safe storage holding the posting key alone adds the active key it derives; the posting key\'s field takes none', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'active');
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/permissions`);
    await page.getByTestId('login-key-action').click({ timeout: HYDRATION_TIMEOUT });

    const loginForm = new LoginForm(page);
    await expect(loginForm.wifInput).toHaveAttribute('placeholder', 'WIF posting private key');
    await loginForm.wifInput.fill(STUB_MASTER_PASSWORD);
    await expect(loginForm.wifInputErrorMessage).toHaveText('Invalid WIF key');
    await loginForm.wifInput.fill(STUB_KEYS.posting.wif);
    await loginForm.passwordInput.fill(SAFE_STORAGE_PASSWORD);
    await loginForm.saveSignInButton.click();
    await expect(loginForm.loginDialog).toHaveCount(0, { timeout: HYDRATION_TIMEOUT });

    // Not a reload: the seeded session would replace the one just signed in
    await page.getByTestId('wallet-balances-link').click();
    await submitTransfer(page);
    await expect(loginForm.enterYourPasswordForm).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await loginForm.passwordToUnlockKeyInput.fill(SAFE_STORAGE_PASSWORD);
    await loginForm.passwordToUnlockKeySubmitButton.click();
    await expect(loginForm.enterYourPasswordForm).toContainText('Enter your key and keep it in safe storage');
    await expect(loginForm.postingPrivateKeyInput).toHaveAttribute('placeholder', FIELD);
    await loginForm.postingPrivateKeyInput.fill(WRONG_PASSWORD);
    await loginForm.postingPrivateKeySubmitButton.click();
    await expect(loginForm.passwordErrorMessageEnterYourWifKey).toHaveText(NEITHER_ERROR);
    await loginForm.postingPrivateKeyInput.fill(STUB_MASTER_PASSWORD);
    await loginForm.postingPrivateKeySubmitButton.click();
    await expectTransferSent(broadcasts);
    await expectNowhere(page, STUB_MASTER_PASSWORD);
  });

  test('WALLET-MASTER-PASSWORD-06 — it is no safe storage password, whichever of the two fields is filled last', async ({
    page
  }) => {
    const loginForm = await openLoginDialog(page);
    await loginForm.usernameInput.fill(STUB_ACCOUNT);
    await loginForm.wifInput.fill(STUB_KEYS.active.wif);
    await loginForm.passwordInput.fill(STUB_MASTER_PASSWORD);
    await expect(loginForm.passwordErrorMessage).toHaveText(MASTER_PASSWORD_ERROR, { timeout: HYDRATION_TIMEOUT });
    await expect(loginForm.saveSignInButton).toBeDisabled();

    await loginForm.wifInput.fill('');
    await loginForm.passwordInput.fill(STUB_MASTER_PASSWORD);
    await expect(loginForm.passwordErrorMessage).toHaveCount(0);
    await loginForm.wifInput.fill(STUB_MASTER_PASSWORD);
    await page.keyboard.press('Tab');
    await expect(loginForm.passwordErrorMessage).toHaveText(MASTER_PASSWORD_ERROR);
    await expect(loginForm.saveSignInButton).toBeDisabled();

    await loginForm.passwordInput.fill(SAFE_STORAGE_PASSWORD);
    await expect(loginForm.saveSignInButton).toBeEnabled();
  });
});
