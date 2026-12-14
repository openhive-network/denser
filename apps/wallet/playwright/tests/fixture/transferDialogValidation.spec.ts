import type { Server } from 'node:http';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { openBalanceMenuDialog } from '../support/balanceMenu';
import { WALLET_BASE_PATH } from '../support/basePath';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub, stubAccountWith } from '../support/walletApiStub';

/**
 * The Transfer To Account dialog checks the recipient and the amount before its confirmation:
 * each error is shown under its own field, which is marked invalid and described by it, and a
 * name that is not a well-formed account name is never looked up (find_accounts throws on one
 * longer than 16 characters). The stub balance is 1,234.567 HIVE. Nothing is broadcast.
 */

/** 20 characters: past the chain's 16-character limit. */
const TOO_LONG_ACCOUNT = 'nieistniejacekonto99';
/** Well formed, but the stub node has no account for it. */
const MISSING_ACCOUNT = 'brakkonta9x';
/** Well formed; the node answers its lookup with an error. */
const FAILING_LOOKUP_ACCOUNT = 'lookupfails1';
/** Well formed; its lookup never reaches a node, as offline. */
const UNREACHABLE_LOOKUP_ACCOUNT = 'nonetwork1';
const ABOVE_BALANCE = '5000';
/** Well formed, and the stub node knows it. */
const KNOWN_ACCOUNT = 'odbiorca1';

let stub: Server;
const lookedUpNames: string[] = [];

test.beforeAll(async () => {
  const findAccounts = stubAccountWith({})['database_api.find_accounts'];
  stub = await startWalletApiStub(undefined, {
    'database_api.find_accounts': ({ accounts = [] }) => {
      lookedUpNames.push(...accounts);
      return findAccounts({ accounts: accounts.filter((name) => name !== MISSING_ACCOUNT) });
    }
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

const openTransferDialog = async (
  page: Page,
  { item, dialogName } = { item: 'Transfer', dialogName: 'Transfer To Account' }
): Promise<Locator> => {
  await logInAsStubAccount(page, 'active');
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);
  return openBalanceMenuDialog(page, page.getByTestId('wallet-hive-value').getByRole('button'), item, dialogName);
};

const recipientInput = (dialog: Locator) => dialog.locator('input[cmdk-input]');

const submit = async (
  dialog: Locator,
  recipient: string,
  amount: string,
  { amountLabel, next } = { amountLabel: 'Amount', next: 'Next' }
) => {
  await recipientInput(dialog).fill(recipient);
  await dialog.getByLabel(amountLabel, { exact: true }).fill(amount);
  await dialog.getByRole('button', { name: next }).click();
};

/** The field is invalid and its description is `message`. */
const expectFieldError = async (field: Locator, message: string) => {
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(message);
};

const confirmDialog = (page: Page) => page.getByRole('dialog', { name: 'Confirm Transfer To Account' });

test.describe('Transfer dialog validation', () => {
  test('WALLET-TX-VALIDATE-01 — a recipient over 16 characters is refused under To without a lookup, next to the amount error', async ({
    page
  }) => {
    const dialog = await openTransferDialog(page);
    await submit(dialog, TOO_LONG_ACCOUNT, ABOVE_BALANCE);

    await expectFieldError(recipientInput(dialog), 'Account name is too long. Use max 16 characters.');
    await expectFieldError(dialog.getByLabel('Amount', { exact: true }), 'Insufficient funds.');
    await expect(confirmDialog(page)).toBeHidden();
    expect(lookedUpNames).not.toContain(TOO_LONG_ACCOUNT);
  });

  test('WALLET-TX-VALIDATE-02 — an account the node does not know is reported under To, not under Amount', async ({
    page
  }) => {
    const dialog = await openTransferDialog(page);
    await submit(dialog, MISSING_ACCOUNT, '1');

    await expectFieldError(recipientInput(dialog), 'Account not found.');
    const amount = dialog.getByLabel('Amount', { exact: true });
    await expect(amount).toHaveAttribute('aria-invalid', 'false');
    await expect(amount).not.toHaveAttribute('aria-describedby');
    await expect(confirmDialog(page)).toBeHidden();
  });

  test('WALLET-TX-VALIDATE-03 — a failed recipient lookup is reported under To instead of leaving Next inert', async ({
    page
  }) => {
    await page.route('**/*', async (route) => {
      const body = route.request().postData() ?? '';
      if (!body.includes('find_accounts') || !body.includes(FAILING_LOOKUP_ACCOUNT)) return route.fallback();
      const { id } = JSON.parse(body);
      await route.fulfill({
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Assert Exception' }, id })
      });
    });
    const dialog = await openTransferDialog(page);
    await submit(dialog, FAILING_LOOKUP_ACCOUNT, '1');

    await expectFieldError(recipientInput(dialog), 'Could not check the account. Try again later.');
    await expect(confirmDialog(page)).toBeHidden();
  });

  test('WALLET-TX-VALIDATE-05 — a recipient lookup that reaches no node reports a connection problem, not the account', async ({
    page
  }) => {
    await page.route('**/*', (route) => {
      const body = route.request().postData() ?? '';
      if (!body.includes('find_accounts') || !body.includes(UNREACHABLE_LOOKUP_ACCOUNT)) return route.fallback();
      return route.abort('internetdisconnected');
    });
    const dialog = await openTransferDialog(page);
    await submit(dialog, UNREACHABLE_LOOKUP_ACCOUNT, '1');

    await expectFieldError(
      recipientInput(dialog),
      "Couldn't reach the server to check this account. Check your connection and try again."
    );
    await expect(confirmDialog(page)).toBeHidden();
  });

  test('WALLET-TX-VALIDATE-06 — in English "1,000" is refused as an amount, not read as 1, and no confirmation opens', async ({
    page
  }) => {
    const dialog = await openTransferDialog(page);
    await submit(dialog, KNOWN_ACCOUNT, '1,000');

    await expectFieldError(dialog.getByLabel('Amount', { exact: true }), 'Amount is not a valid number.');
    await expect(confirmDialog(page)).toBeHidden();
  });

  test('WALLET-TX-VALIDATE-07 — in Polish "1,5" is the decimal comma: the confirmation states 1,500 HIVE', async ({
    page,
    baseURL
  }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'pl', url: baseURL }]);
    const dialog = await openTransferDialog(page, { item: 'Przelew', dialogName: 'Przelew na konto' });
    await submit(dialog, KNOWN_ACCOUNT, '1,5', { amountLabel: 'Kwota', next: 'Dalej' });

    const confirmation = page.getByRole('dialog', { name: 'Potwierdź przelew na konto' });
    // The read-only amount, after its From and To rows.
    await expect(confirmation.locator('input').nth(2)).toHaveValue('1,500 HIVE');
  });

  test('WALLET-TX-VALIDATE-11 — in Polish the recipient suggestion listbox is named in Polish, not cmdk\'s "Suggestions"', async ({
    page,
    baseURL
  }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'pl', url: baseURL }]);
    const dialog = await openTransferDialog(page, { item: 'Przelew', dialogName: 'Przelew na konto' });
    await recipientInput(dialog).fill('stub-f');

    const listbox = dialog.getByRole('listbox');
    await expect(listbox).toHaveAccessibleName('Podpowiedzi odbiorców');
    await expect(listbox.getByRole('option', { name: /^stub-followed / })).toBeVisible();
  });

  test.describe('in Spanish, where "." groups thousands', () => {
    const SPANISH = { amountLabel: 'Cantidad', next: 'Siguiente' };
    const openSpanishDialog = async (page: Page, baseURL: string | undefined) => {
      await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'es', url: baseURL }]);
      return openTransferDialog(page, { item: 'Transferir', dialogName: 'Transferir a cuenta' });
    };
    // The read-only amount, after its From and To rows.
    const confirmedAmount = (page: Page) =>
      page.getByRole('dialog', { name: 'Confirmar la transferencia a la cuenta' }).locator('input').nth(2);

    test('WALLET-TX-VALIDATE-08 — "1.000" is refused as an amount, not read as 1, and no confirmation opens', async ({
      page,
      baseURL
    }) => {
      const dialog = await openSpanishDialog(page, baseURL);
      await submit(dialog, KNOWN_ACCOUNT, '1.000', SPANISH);

      await expectFieldError(
        dialog.getByLabel(SPANISH.amountLabel, { exact: true }),
        'La cantidad no es un número válido.'
      );
      await expect(confirmedAmount(page)).toBeHidden();
    });

    test('WALLET-TX-VALIDATE-09 — "1,5" is the decimal comma: the confirmation states 1,500 HIVE', async ({
      page,
      baseURL
    }) => {
      const dialog = await openSpanishDialog(page, baseURL);
      await submit(dialog, KNOWN_ACCOUNT, '1,5', SPANISH);

      await expect(confirmedAmount(page)).toHaveValue('1,500 HIVE');
    });

    test('WALLET-TX-VALIDATE-10 — the balance button fills the amount with a decimal comma and confirms it', async ({
      page,
      baseURL
    }) => {
      const dialog = await openSpanishDialog(page, baseURL);
      await recipientInput(dialog).fill(KNOWN_ACCOUNT);
      await dialog.getByRole('button', { name: /^Saldo:/ }).click();
      await expect(dialog.getByLabel(SPANISH.amountLabel, { exact: true })).toHaveValue('1234,567');
      await dialog.getByRole('button', { name: SPANISH.next }).click();

      await expect(confirmedAmount(page)).toHaveValue('1234,567 HIVE');
    });
  });

  test('WALLET-TX-VALIDATE-04 — From, Amount and Memo are labelled, and Tab moves from Amount to its currency', async ({
    page
  }) => {
    const dialog = await openTransferDialog(page);

    await expect(dialog.getByLabel('From', { exact: true })).toHaveValue(STUB_ACCOUNT);
    await expect(dialog.getByLabel('Memo', { exact: true })).toBeEditable();
    const amount = dialog.getByLabel('Amount', { exact: true });

    await recipientInput(dialog).focus();
    await page.keyboard.press('Tab');
    await expect(amount).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('combobox', { name: 'Currency' })).toBeFocused();
  });
});
