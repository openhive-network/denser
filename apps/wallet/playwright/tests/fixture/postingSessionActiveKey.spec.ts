import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { openBalanceMenuDialog } from '../support/balanceMenu';
import { WALLET_BASE_PATH } from '../support/basePath';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { installBroadcastInterceptor, type InterceptedBroadcast } from '../support/broadcastInterceptor';
import {
  STUB_ACCOUNT,
  STUB_FOLLOWED,
  logInAsStubAccount,
  startWalletApiStub,
  storeStubAccountKey,
  stubRcAccountsWith
} from '../support/walletApiStub';
import { expectTransferOperation, naiAsset } from '../support/walletOperations';
import { openOtherTab, signInInTab, signOutInTab } from '../support/otherTab';

/**
 * Where the blog and the wallet share one origin they share the session, so the wallet can find a
 * posting-key session the blog signed in. The wallet opens it as the user's own: balances, owner
 * views and the account menu, and signs posting-authority operations (Delegate RC) with the posting
 * key. An operation needing the active key asks for it when it is signed: cancelling sends nothing,
 * entering it signs and sends the operation once. Remembered for the tab, it signs later operations
 * without asking, stored nowhere, until a reload. A broadcast the node rejects for a missing
 * authority reads as a message naming the key, not as the node's answer. A sign-out in another tab
 * closes the prompt, and a key entered after one, the active key or the session's own one, is neither
 * used nor kept. An account switch in another tab closes the prompt too, and the message says the
 * sign-in changed. Reads come from the stub node (support/walletApiStub.ts).
 */

const HYDRATION_TIMEOUT = 30_000;

/** Randomly generated, of no account. */
const ACTIVE_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';
/** Randomly generated, of no account. */
const POSTING_WIF = '5JSTSDF5nUcChE6SeyWG28ktUevv1Bg6rUnmueRQw2cxyGqE4oT';

const ACTIVE_KEY_PROMPT = 'Enter your active key';
const SIGN_IN_CHANGED = 'Your sign-in changed before this was done. Try again.';
const DELEGATE_RC = 'Delegate RC';
/** The transfer dialog's labels and the expected message, in each locale checked. */
const LOCALES = [
  {
    locale: 'en',
    transfer: 'Transfer',
    dialog: 'Transfer To Account',
    following: 'Following',
    amount: 'Amount',
    next: 'Next',
    confirm: 'Confirm Transfer To Account',
    message: 'This operation needs your active key. Sign in with your active key and try again.'
  },
  {
    locale: 'pl',
    transfer: 'Przelew',
    dialog: 'Przelew na konto',
    following: 'obserwujesz',
    amount: 'Kwota',
    next: 'Dalej',
    confirm: 'Potwierdź przelew na konto',
    message: 'Ta operacja wymaga klucza Active. Zaloguj się kluczem Active i spróbuj ponownie.'
  }
];
type LocaleLabels = (typeof LOCALES)[number];
const EN_LABELS = LOCALES[0];

const OWNER_TAB_TEST_IDS = [
  'wallet-permissions-link',
  'wallet-password-link',
  'wallet-communities-link',
  'wallet-authorities-link'
];

/** hived's answer to a transfer signed with a posting key, trimmed of its stack. */
const MISSING_ACTIVE_AUTH_ERROR = {
  code: -32003,
  message: `missing required active authority:Missing Active Authority ${STUB_ACCOUNT}`,
  data: {
    code: 3010000,
    name: 'tx_missing_active_auth',
    message: 'missing required active authority',
    stack: [{ context: { level: 'error', file: 'transaction_util.hpp', line: 109 }, format: 'Missing Active Authority ${id}' }]
  }
};

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(undefined, stubRcAccountsWith({}));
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

const ownTransfersPage = `${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`;

const storedUser = (page: Page) =>
  page.evaluate((): unknown => JSON.parse(window.localStorage.getItem('user') ?? 'null'));

/** Answers `verify_authority` as valid and every broadcast with `error`; returns the broadcast count. */
const rejectBroadcasts = async (page: Page, error: unknown): Promise<{ count: number }> => {
  const broadcasts = { count: 0 };
  await page.route(
    (url) => url.hostname === '127.0.0.1' && url.port === String(FIXTURE_API_PORT),
    async (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      const body: { method?: string; id?: number } | null = request.postDataJSON();
      const method = body?.method ?? '';
      if (method === 'database_api.verify_authority') {
        return route.fulfill({ json: { jsonrpc: '2.0', id: body?.id ?? 1, result: { valid: true } } });
      }
      if (method.endsWith('broadcast_transaction') || method.endsWith('broadcast_transaction_synchronous')) {
        broadcasts.count++;
        return route.fulfill({ json: { jsonrpc: '2.0', id: body?.id ?? 1, error } });
      }
      return route.continue();
    }
  );
  return broadcasts;
};

/** Submits a 1 HIVE transfer to STUB_FOLLOWED from the HIVE balance menu of the session's own page. */
/**
 * Transfers `amount` HIVE to STUB_FOLLOWED. A later transfer of a test takes another amount: the same
 * operations while the first may still apply would send its transaction again, signing nothing.
 */
const submitTransfer = async (page: Page, labels: LocaleLabels, amount = '1') => {
  const dialog = await openBalanceMenuDialog(
    page,
    page.getByTestId('wallet-hive-value').getByRole('button'),
    labels.transfer,
    labels.dialog
  );
  await dialog.locator('input[cmdk-input]').fill('stub-f');
  await dialog.getByRole('option', { name: `${STUB_FOLLOWED} (${labels.following})` }).click();
  await dialog.getByPlaceholder(labels.amount).fill(amount);
  await dialog.getByRole('button', { name: labels.next }).click();
  await page.getByRole('dialog', { name: labels.confirm }).getByRole('button', { name: 'OK' }).click();
};

/**
 * The account's own wallet, as an owner sees it: the header names the account (`avatarName`), owner
 * tabs and menus show
 */
const expectOwnWallet = async (page: Page, avatarName: string | RegExp = `${STUB_ACCOUNT} account menu, posting key`) => {
  await expect(page.getByTestId('profile-avatar-button')).toHaveAccessibleName(avatarName, {
    timeout: HYDRATION_TIMEOUT
  });
  await expect(page.getByRole('button', { name: 'Login', exact: true })).toHaveCount(0);
  for (const testId of OWNER_TAB_TEST_IDS) await expect(page.getByTestId(testId)).toBeVisible();
  await expect(page.getByTestId('wallet-hive-value').getByRole('button')).toBeVisible();
};

/** The single operation of `call`'s transaction, as wax's API JSON carries it */
const broadcastOperation = (call: InterceptedBroadcast) => {
  const trx = (call.params as { trx?: { operations?: { type?: string; value?: Record<string, unknown> }[] } })
    .trx;
  expect(trx?.operations).toHaveLength(1);
  return trx?.operations?.[0];
};

const activeKeyPrompt = (page: Page) => page.getByRole('dialog').filter({ hasText: ACTIVE_KEY_PROMPT });

const storedActiveKey = (page: Page) =>
  page.evaluate((key) => window.localStorage.getItem(key), `wif.${STUB_ACCOUNT}@active`);

/** Every WIF key stored for the account */
const storedWifKeys = (page: Page) =>
  page.evaluate(
    (prefix) => Object.keys(window.localStorage).filter((key) => key.startsWith(prefix)),
    `wif.${STUB_ACCOUNT}@`
  );

/** Another tab signed out, and this tab has not heard of it yet: a tab's own write fires no storage event here */
const signOutUnheard = (page: Page) =>
  page.evaluate(() =>
    window.localStorage.setItem(
      'user',
      JSON.stringify({ isLoggedIn: false, username: '', loginType: 'wif', keyType: 'posting' })
    )
  );

test.describe('A posting-key session on the wallet', () => {
  test('WALLET-POSTING-SESSION-01 — opens the own wallet from the wallet home, without asking for the active key', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await page.goto(WALLET_BASE_PATH);

    await expect(page).toHaveURL(new RegExp(`${ownTransfersPage}$`), { timeout: HYDRATION_TIMEOUT });
    await expectOwnWallet(page);
    await expect(page.getByTestId('login-key-badge')).toHaveCount(0);
    // The blog's session is left as it was
    expect(await storedUser(page)).toMatchObject({ isLoggedIn: true, username: STUB_ACCOUNT, keyType: 'posting' });
    expect(broadcasts.calls).toEqual([]);
  });

  test('WALLET-POSTING-SESSION-02 — a safe-storage posting session opens the own wallet too', async ({ page }) => {
    await logInAsStubAccount(page, { loginType: 'hbauth', keyType: 'posting' });
    await page.goto(ownTransfersPage);

    // The keys safe storage holds are read once the account menu opens: until then the avatar names no key
    await expectOwnWallet(page, new RegExp(`^${STUB_ACCOUNT} account menu`));
  });

  test('WALLET-POSTING-SESSION-03 — Delegate RC signs with the posting key, without asking for the active key', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);

    const trigger = page.getByRole('button', { name: DELEGATE_RC, exact: true });
    const dialog = page.getByRole('dialog', { name: DELEGATE_RC, exact: true });
    await expect(async () => {
      await trigger.click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: HYDRATION_TIMEOUT });
    await dialog.getByRole('button', { name: '25%' }).click();
    await dialog.getByLabel('To Account').fill(STUB_FOLLOWED);
    await dialog.getByRole('button', { name: DELEGATE_RC, exact: true }).click();

    await broadcasts.waitForCount(1);
    const operation = broadcastOperation(broadcasts.calls[0]);
    expect(operation?.type).toBe('custom_json_operation');
    expect(operation?.value).toMatchObject({ id: 'rc', required_auths: [], required_posting_auths: [STUB_ACCOUNT] });
    await expect(activeKeyPrompt(page)).toHaveCount(0);
  });

  test('WALLET-POSTING-SESSION-04 — a transfer asks for the active key; cancelling sends nothing and shows no error', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await page.keyboard.press('Escape');
    await expect(prompt).toHaveCount(0);

    await expect(page.getByTestId('error-toast-content')).toHaveCount(0);
    await expect(page.getByTestId('missing-authority-message')).toHaveCount(0);
    expect(broadcasts.calls).toEqual([]);
  });

  test('WALLET-POSTING-SESSION-09 — the active key prompt offers Submit and Cancel; Cancel closes it and sends nothing', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await expect(prompt.getByTestId('password-submit-button')).toHaveText('Submit');
    await expect(prompt.getByRole('button', { name: 'Reset' })).toHaveCount(0);
    await prompt.getByTestId('posting-private-key-input').fill(ACTIVE_WIF);
    await prompt.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(prompt).toHaveCount(0);

    await expect(page.getByTestId('error-toast-content')).toHaveCount(0);
    expect(broadcasts.calls).toEqual([]);
    expect(await storedActiveKey(page)).toBeNull();
  });

  test('WALLET-POSTING-SESSION-05 — the active key entered for a transfer signs it, sent once and not kept', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await prompt.getByTestId('posting-private-key-input').fill(ACTIVE_WIF);
    await prompt.getByTestId('password-submit-button').click();

    await broadcasts.waitForCount(1);
    expectTransferOperation(broadcasts.calls[0], {
      from: STUB_ACCOUNT,
      to: STUB_FOLLOWED,
      amount: naiAsset('1.000 HIVE'),
      memo: ''
    });
    await expect(prompt).toHaveCount(0);
    expect(broadcasts.calls).toHaveLength(1);
    expect(await storedActiveKey(page)).toBeNull();
    expect(await storedUser(page)).toMatchObject({ isLoggedIn: true, username: STUB_ACCOUNT, keyType: 'posting' });
  });

  test('WALLET-POSTING-SESSION-10 — the active key remembered for the tab signs the next transfer unasked, stored nowhere, and is asked for again after a reload', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await prompt.getByTestId('posting-private-key-input').fill(ACTIVE_WIF);
    await prompt.getByTestId('remember-key-tab').check();
    await prompt.getByTestId('password-submit-button').click();
    await broadcasts.waitForCount(1);
    await expect(prompt).toHaveCount(0);
    // The transfer dialog stays open after sending
    const transferDialog = page.getByRole('dialog', { name: EN_LABELS.dialog, exact: true });
    await transferDialog.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await submitTransfer(page, EN_LABELS, '2');
    await broadcasts.waitForCount(2);
    await expect(prompt).toHaveCount(0);
    expect(await storedActiveKey(page)).toBeNull();

    await page.reload();
    await submitTransfer(page, EN_LABELS, '3');
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    expect(broadcasts.calls).toHaveLength(2);
  });

  test('WALLET-POSTING-SESSION-06 — a sign-out in another tab closes the active key prompt; nothing is sent', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    const otherTab = await openOtherTab(page);
    await signOutInTab(otherTab);

    await expect(prompt).toHaveCount(0);
    await expect(page.getByTestId('signed-out-message')).toHaveText('You are signed out. Sign in and try again.');
    expect(broadcasts.calls).toEqual([]);
    expect(await storedActiveKey(page)).toBeNull();
  });

  test('WALLET-POSTING-SESSION-07 — the active key entered after a sign-out elsewhere is neither sent nor kept', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await signOutUnheard(page);
    await prompt.getByTestId('posting-private-key-input').fill(ACTIVE_WIF);
    await prompt.getByTestId('remember-key-tab').check();
    await prompt.getByTestId('password-submit-button').click();

    await expect(page.getByTestId('signed-out-message')).toHaveText('You are signed out. Sign in and try again.', {
      timeout: HYDRATION_TIMEOUT
    });
    expect(broadcasts.calls).toEqual([]);
    expect(await storedActiveKey(page)).toBeNull();
  });

  test("WALLET-POSTING-SESSION-08 — the session's own key entered after a sign-out elsewhere is neither sent nor kept", async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'active');
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    // The prompt for the key the session signed in with, not stored: the active key here
    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await signOutUnheard(page);
    await prompt.getByTestId('posting-private-key-input').fill(ACTIVE_WIF);
    await prompt.getByTestId('remember-key-tab').check();
    await prompt.getByTestId('password-submit-button').click();

    await expect(page.getByTestId('signed-out-message')).toHaveText('You are signed out. Sign in and try again.', {
      timeout: HYDRATION_TIMEOUT
    });
    expect(broadcasts.calls).toEqual([]);
    expect(await storedWifKeys(page)).toEqual([]);
  });

  test('WALLET-POSTING-SESSION-11 — an account switch in another tab closes the active key prompt and says the sign-in changed; nothing is sent', async ({
    page
  }) => {
    const broadcasts = await installBroadcastInterceptor(page);
    await logInAsStubAccount(page, 'posting');
    await storeStubAccountKey(page, 'posting', POSTING_WIF);
    await page.goto(ownTransfersPage);
    await submitTransfer(page, EN_LABELS);

    const prompt = activeKeyPrompt(page);
    await expect(prompt).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await signInInTab(await openOtherTab(page), page, STUB_FOLLOWED);

    await expect(prompt).toHaveCount(0);
    await expect(page.getByTestId('sign-in-changed-message')).toHaveText(SIGN_IN_CHANGED);
    await expect(page.getByTestId('signed-out-message')).toHaveCount(0);
    expect(broadcasts.calls).toEqual([]);
    expect(await storedActiveKey(page)).toBeNull();
  });
});

test.describe('A broadcast rejected for missing authority', () => {
  for (const labels of LOCALES) {
    test(`WALLET-MISSING-AUTH-01-${labels.locale} — names the key it needs, without the node's answer`, async ({
      page,
      context,
      baseURL
    }) => {
      await context.addCookies([{ name: 'NEXT_LOCALE', value: labels.locale, url: baseURL }]);
      const broadcasts = await rejectBroadcasts(page, MISSING_ACTIVE_AUTH_ERROR);
      await logInAsStubAccount(page, 'active');
      await storeStubAccountKey(page, 'active', ACTIVE_WIF);
      await page.goto(ownTransfersPage);
      await submitTransfer(page, labels);

      await expect(page.getByTestId('missing-authority-message')).toHaveText(labels.message, {
        timeout: HYDRATION_TIMEOUT
      });
      expect(broadcasts.count).toBeGreaterThan(0);
      await expect(page.getByText('tx_missing_active_auth')).toHaveCount(0);
      await expect(page.getByTestId('error-toast-content')).toHaveCount(0);
    });
  }
});
