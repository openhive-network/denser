import type { Server } from 'node:http';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import {
  STUB_ACCOUNT,
  STUB_FOLLOWED,
  logInAsStubAccount,
  startWalletApiStub,
  stubAccountWith,
  stubRcAccountsWith
} from '../support/walletApiStub';

/**
 * The Delegate RC dialog of the Resource Credits row: its slider moves in percent of the available
 * RC, the recipient autocompletes from the transfer suggestions and is looked up on chain, and
 * closing the dialog forgets what was entered.
 * STUB_ACCOUNT's RC manabar has fully regenerated to its max_rc of 1,000,000,000,000 RC
 * (1000 billion) at the stub's head block time, none of it an account creation adjustment unless a
 * test sets one. Nothing is broadcast.
 */

const HYDRATION_TIMEOUT = 30_000;
const DIALOG_NAME = 'Delegate RC';
/** On packages/ui/config/lists/bad-actor-list.ts; the stub node has an account for it. */
const BAD_ACTOR = 'aalpha';
/** A name the stub node has no account for. */
const MISSING_ACCOUNT = 'quest4test1zz';
/** 750 billion RC, as the stub's `vests` asset amount: leaves 250 billion of the max delegatable. */
const CREATION_ADJUSTMENT = { amount: '750000000000', precision: 6, nai: '@@000000037' };
/**
 * The chain's smallest RC delegation at the stub's 3.000 HIVE account creation fee and vesting share
 * price: 1.000 HIVE in VESTS, 1,833,333,333 RC, stated rounded up so that the stated amount is enough.
 */
const MIN_DELEGATION_NOTE = 'Minimum delegation is 1.84 bil RC.';
/** The stub's head block time, as a manabar's last_update_time: its current_mana has not regenerated. */
const HEAD_BLOCK_TIME = 1_790_856_000;

let stub: Server;
let rcAccountFields: Record<string, unknown> = {};
/** Raw RC STUB_ACCOUNT delegates to STUB_FOLLOWED; none unless a test sets it. */
let delegatedToFollowed = 0;

test.beforeAll(async () => {
  const findAccounts = stubAccountWith({})['database_api.find_accounts'];
  stub = await startWalletApiStub(undefined, {
    'database_api.find_accounts': ({ accounts = [] }) =>
      findAccounts({ accounts: accounts.filter((name) => name !== MISSING_ACCOUNT) }),
    'rc_api.find_rc_accounts': (params) => stubRcAccountsWith(rcAccountFields)['rc_api.find_rc_accounts'](params),
    'rc_api.list_rc_direct_delegations': () => ({
      rc_direct_delegations: delegatedToFollowed
        ? [{ from: STUB_ACCOUNT, to: STUB_FOLLOWED, delegated_rc: delegatedToFollowed }]
        : []
    })
  });
});

test.afterEach(() => {
  rcAccountFields = {};
  delegatedToFollowed = 0;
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

const openDelegateRcDialog = async (page: Page): Promise<{ trigger: Locator; dialog: Locator }> => {
  const trigger = page.getByRole('button', { name: DIALOG_NAME, exact: true });
  const dialog = page.getByRole('dialog', { name: DIALOG_NAME, exact: true });
  await expect(async () => {
    await trigger.click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
  return { trigger, dialog };
};

const gotoTransfers = async (page: Page) => {
  await logInAsStubAccount(page);
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);
};

test.describe('Delegate RC dialog', () => {
  test('WALLET-RC-01 — the slider is a named modal control that steps by 1 % and 10 % of the available RC', async ({
    page
  }) => {
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const slider = dialog.getByRole('slider', { name: 'RC amount' });
    const amount = dialog.getByLabel('RC amount (billions)');

    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.getByText('0.00 bil / 1,000.00 bil RC')).toBeVisible();

    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuenow', '1');
    await expect(slider).toHaveAttribute('aria-valuetext', '10.00 billion RC, 1%');
    await expect(amount).toHaveValue('10');

    await page.keyboard.press('PageUp');
    await expect(slider).toHaveAttribute('aria-valuenow', '11');
    await expect(amount).toHaveValue('110');
    await expect(dialog.getByText('110.00 bil / 1,000.00 bil RC')).toBeVisible();

    await page.keyboard.press('End');
    await expect(slider).toHaveAttribute('aria-valuenow', '100');
    await expect(amount).toHaveValue('1000');

    await page.keyboard.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    await expect(amount).toHaveValue('0');
  });

  test('WALLET-RC-02 — a recipient without an account is refused inline, an existing one enables Delegate RC', async ({
    page
  }) => {
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const recipient = dialog.getByLabel('To Account');
    const submit = dialog.getByRole('button', { name: DIALOG_NAME, exact: true });

    await dialog.getByRole('button', { name: '25%' }).click();
    await recipient.fill(MISSING_ACCOUNT);
    await expect(dialog.getByText('Account not found.')).toBeVisible();
    await expect(recipient).toHaveAttribute('aria-invalid', 'true');
    await expect(submit).toBeDisabled();

    await recipient.fill(STUB_FOLLOWED);
    await expect(dialog.getByText('Account not found.')).toBeHidden();
    await expect(submit).toBeEnabled();
  });

  test('WALLET-RC-03 — delegating almost all RC warns, and closing the dialog clears the form', async ({
    page
  }) => {
    await gotoTransfers(page);
    const { trigger, dialog } = await openDelegateRcDialog(page);
    const recipient = dialog.getByLabel('To Account');
    const amount = dialog.getByLabel('RC amount (billions)');
    const warning = dialog.getByRole('alert').filter({ hasText: 'of your available RC' });

    await dialog.getByRole('button', { name: '75%' }).click();
    await expect(warning).toHaveCount(0);
    await recipient.fill(MISSING_ACCOUNT);
    await dialog.getByRole('button', { name: '100%' }).click();
    await expect(warning).toContainText('100%');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await trigger.click();
    await expect(recipient).toHaveValue('');
    await expect(amount).toHaveValue('0');
    await expect(warning).toHaveCount(0);

    await recipient.fill(STUB_FOLLOWED);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await trigger.click();
    await expect(recipient).toHaveValue('');
  });

  test('WALLET-RC-04 — the recipient is a combobox whose suggestions the keyboard picks, and Esc closes only the suggestions', async ({
    page
  }) => {
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const recipient = dialog.getByRole('combobox', { name: 'To Account' });
    const suggestion = dialog.getByRole('option', { name: `${STUB_FOLLOWED} (Following)` });
    const submit = dialog.getByRole('button', { name: DIALOG_NAME, exact: true });

    await dialog.getByRole('button', { name: '25%' }).click();
    await recipient.fill('stub-f');
    await expect(suggestion).toBeVisible();
    await recipient.press('Escape');
    await expect(suggestion).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(recipient).toHaveValue('stub-f');

    await recipient.fill('stub-fo');
    await recipient.press('ArrowDown');
    await recipient.press('ArrowUp');
    await expect(suggestion).toHaveAttribute('aria-selected', 'true');
    await recipient.press('Enter');
    await expect(recipient).toHaveValue(STUB_FOLLOWED);
    await expect(suggestion).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(submit).toBeEnabled();
    await expect(dialog.getByText('Account not found.')).toBeHidden();

    await recipient.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('WALLET-RC-05 — the suggestions close when the focus leaves the recipient, span its width and expose the highlighted one', async ({
    page
  }) => {
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const recipient = dialog.getByRole('combobox', { name: 'To Account' });
    const suggestion = dialog.getByRole('option', { name: `${STUB_FOLLOWED} (Following)` });

    await recipient.fill('stub-fo');
    await expect(suggestion).toBeVisible();
    const [inputBox, optionBox] = await Promise.all([
      recipient.locator('xpath=..').boundingBox(),
      suggestion.boundingBox()
    ]);
    // Within the suggestion group's padding of the input's width.
    expect(optionBox?.width).toBeGreaterThanOrEqual((inputBox?.width ?? 0) - 16);

    await recipient.press('ArrowDown');
    await expect(recipient).toHaveAttribute('aria-activedescendant', (await suggestion.getAttribute('id')) ?? '');

    await recipient.press('Tab');
    await expect(suggestion).toBeHidden();
    await expect(recipient).toHaveAttribute('aria-expanded', 'false');
  });

  test('WALLET-RC-06 — in Polish the Resource Credits block and the dialog are Polish', async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'pl', url: baseURL }]);
    await logInAsStubAccount(page);
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);
    await expect(page.getByRole('heading', { name: 'Punkty zasobów (RC)' })).toBeVisible({
      timeout: HYDRATION_TIMEOUT
    });
    await expect(page.getByRole('heading', { name: 'Głos za', exact: true })).toBeVisible();
    await expect(page.getByText('Maks.:').first()).toBeVisible();

    const trigger = page.getByRole('button', { name: 'Deleguj RC', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Deleguj RC', exact: true });
    await expect(async () => {
      await trigger.click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: HYDRATION_TIMEOUT });
    await expect(dialog.getByText('0,00 mld / 1000,00 mld RC')).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Do konta' }).fill('stub-fo');
    await expect(dialog.getByRole('option', { name: `${STUB_FOLLOWED} (obserwujesz)` })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Zamknij', exact: true })).toBeVisible();
  });

  test('WALLET-RC-07 — the account creation adjustment is left out of the RC the slider and presets delegate', async ({
    page
  }) => {
    rcAccountFields = { max_rc_creation_adjustment: CREATION_ADJUSTMENT };
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const amount = dialog.getByLabel('RC amount (billions)');
    const warning = dialog.getByRole('alert').filter({ hasText: 'of your available RC' });

    await expect(dialog.getByText('0.00 bil / 250.00 bil RC')).toBeVisible();
    await expect(
      dialog.getByText("750.00 bil RC is your account creation adjustment and can't be delegated.")
    ).toBeVisible();

    await dialog.getByRole('button', { name: '100%' }).click();
    await expect(amount).toHaveValue('250');
    await expect(warning).toContainText('100%');

    await amount.fill('900');
    await expect(amount).toHaveValue('250');
  });

  test('WALLET-RC-08 — a partly spent manabar still delegates what lies above the adjustment, up to its current RC', async ({
    page
  }) => {
    // 600 of the 1000 billion RC left: hived allows min(1000 - 750, 600) = 250 billion.
    rcAccountFields = {
      max_rc_creation_adjustment: CREATION_ADJUSTMENT,
      rc_manabar: { current_mana: '600000000000', last_update_time: HEAD_BLOCK_TIME }
    };
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);

    await expect(dialog.getByText('0.00 bil / 250.00 bil RC')).toBeVisible();
    await dialog.getByRole('button', { name: '100%' }).click();
    await expect(dialog.getByLabel('RC amount (billions)')).toHaveValue('250');
  });

  test('WALLET-RC-09 — received RC is not delegatable, and an existing delegation can be reduced with none left', async ({
    page
  }) => {
    // max_rc 1000 = 600 adjustment + 400 received: nothing of its own to delegate.
    rcAccountFields = {
      max_rc_creation_adjustment: { ...CREATION_ADJUSTMENT, amount: '600000000000' },
      received_delegated_rc: 400_000_000_000
    };
    delegatedToFollowed = 200_000_000_000;
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const amount = dialog.getByLabel('RC amount (billions)');
    const submit = dialog.getByRole('button', { name: DIALOG_NAME, exact: true });

    await expect(dialog.getByText('0.00 bil / 0.00 bil RC')).toBeVisible();

    await dialog.getByLabel('To Account').fill(STUB_FOLLOWED);
    await expect(dialog.getByText('0.00 bil / 200.00 bil RC')).toBeVisible();
    await expect(
      dialog.getByText(
        `You delegate 200.00 bil RC to ${STUB_FOLLOWED} now. The new amount replaces it and can be up to 200.00 bil RC.`
      )
    ).toBeVisible();

    await amount.fill('100');
    await expect(amount).toHaveValue('100');
    await expect(dialog.getByText('100.00 bil / 200.00 bil RC')).toBeVisible();
    await expect(submit).toBeEnabled();

    await amount.fill('300');
    await expect(amount).toHaveValue('200');
  });

  test('WALLET-RC-10 — an amount below the chain minimum keeps Delegate RC disabled, the stated minimum enables it, and a picked suggestion closes the list', async ({
    page
  }) => {
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const recipient = dialog.getByRole('combobox', { name: 'To Account' });
    const suggestion = dialog.getByRole('option', { name: `${STUB_FOLLOWED} (Following)` });
    const amount = dialog.getByLabel('RC amount (billions)');
    const submit = dialog.getByRole('button', { name: DIALOG_NAME, exact: true });

    await expect(dialog.getByText(MIN_DELEGATION_NOTE)).toBeVisible();

    await recipient.fill('stub-fo');
    await suggestion.click();
    await expect(recipient).toHaveValue(STUB_FOLLOWED);
    await expect(suggestion).toBeHidden();

    await amount.fill('1.5');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(submit).toBeDisabled();

    // Half-up rounding states 1.83, which is below the exact 1.833333333 minimum.
    await amount.fill('1.83');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(submit).toBeDisabled();

    // In English a "," is a thousands separator, so it is refused rather than read as the decimal point.
    await amount.fill('1,84');
    await expect(amount).toHaveValue('1,84');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByRole('alert').filter({ hasText: 'Amount is not a valid number.' })).toBeVisible();
    await expect(submit).toBeDisabled();

    await amount.fill('1.84');
    await expect(amount).toHaveAttribute('aria-invalid', 'false');
    await expect(submit).toBeEnabled();
  });

  test('WALLET-RC-11 — when all the delegatable RC is below the minimum the dialog says so and cannot delegate', async ({
    page
  }) => {
    // 999 of the 1000 billion RC are the adjustment: 1 billion delegatable, under the 1.84 billion minimum.
    rcAccountFields = { max_rc_creation_adjustment: { ...CREATION_ADJUSTMENT, amount: '999000000000' } };
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const submit = dialog.getByRole('button', { name: DIALOG_NAME, exact: true });

    await expect(
      dialog.getByText('Minimum delegation is 1.84 bil RC, more than the 1.00 bil RC you can delegate now.')
    ).toBeVisible();

    await dialog.getByLabel('To Account').fill(STUB_FOLLOWED);
    await dialog.getByRole('button', { name: '100%' }).click();
    const amount = dialog.getByLabel('RC amount (billions)');
    await expect(amount).toHaveValue('1');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(submit).toBeDisabled();
  });

  test('WALLET-RC-12 — a recipient on the bad-actor list is refused inline as in the transfer dialog', async ({ page }) => {
    await gotoTransfers(page);
    const { dialog } = await openDelegateRcDialog(page);
    const recipient = dialog.getByLabel('To Account');
    const submit = dialog.getByRole('button', { name: DIALOG_NAME, exact: true });
    const warning = dialog.getByText('Use caution sending to this account.', { exact: false });

    await dialog.getByRole('button', { name: '25%' }).click();
    await recipient.fill(BAD_ACTOR);
    await expect(warning).toBeVisible();
    await expect(recipient).toHaveAttribute('aria-invalid', 'true');
    await expect(submit).toBeDisabled();

    await recipient.fill(STUB_FOLLOWED);
    await expect(warning).toBeHidden();
    await expect(submit).toBeEnabled();
  });
});
