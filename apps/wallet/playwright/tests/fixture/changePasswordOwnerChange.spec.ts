import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { FIXTURE_ACCOUNT_RECOVERY_URL } from '../support/accountRecovery';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub, stubAccountWith } from '../support/walletApiStub';
import { STUB_KEYS, STUB_MASTER_PASSWORD, STUB_RECOVERY_ACCOUNT } from '../support/accountKeys';
import enWallet from '../../../locales/en/common_wallet.json';

/**
 * A current credential the Change Password page refuses reads the account's owner history, and when
 * the owner key was changed within the recovery period, says so under the field, beside the refusal:
 * for a master password whose owner key is the replaced one, that it was the owner key; for another
 * credential, each change and until when the account can be recovered. The typed text, and the keys
 * derived from it, never leave the page. The API answers come from the stub node, whose STUB_ACCOUNT
 * no longer holds the keys STUB_MASTER_PASSWORD derives (support/accountKeys.ts): its previous owner
 * authority, in the owner history, is their owner key. The Blog's sign-in case is
 * apps/blog/playwright/tests/fixture/signInOwnerChange.spec.ts.
 */

const HYDRATION_TIMEOUT = 30_000;
const PAGE = enWallet.change_password_page;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECOVERY_PERIOD_MICROSECONDS = 30 * DAY_MS * 1000;
// The keys STUB_ACCOUNT holds now, of another password
const CURRENT_KEY = 'STM6vJmrwaX5TjgTS9dPH8KsArso5m91fVodJvv91j7G765wqcNM9';
const currentAuthority = { weight_threshold: 1, account_auths: [], key_auths: [[CURRENT_KEY, 1]] };

// The `last_valid_time`s of STUB_ACCOUNT's owner history, set per test
let ownerHistory: string[] = [];
let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(FIXTURE_API_PORT, {
    ...stubAccountWith({
      owner: currentAuthority,
      active: currentAuthority,
      posting: currentAuthority,
      recovery_account: STUB_RECOVERY_ACCOUNT
    }),
    'database_api.find_owner_histories': () => ({
      owner_auths: ownerHistory.map((lastValidTime, id) => ({
        account: STUB_ACCOUNT,
        id,
        last_valid_time: lastValidTime,
        previous_owner_authority: {
          weight_threshold: 1,
          account_auths: [],
          key_auths: [[STUB_KEYS.owner.publicKey, 1]]
        }
      }))
    }),
    'database_api.get_config': () => ({ HIVE_OWNER_AUTH_RECOVERY_PERIOD: RECOVERY_PERIOD_MICROSECONDS })
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

let sent: string[];

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
  ownerHistory = [];
  sent = [];
  page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
});

/** A chain timestamp (UTC, no zone designator) `daysAgo` days before now, whole minutes */
function chainTimeDaysAgo(daysAgo: number): string {
  const time = new Date(Date.now() - daysAgo * DAY_MS);
  time.setUTCSeconds(0, 0);
  return time.toISOString().slice(0, 19);
}

/** Unsets REACT_APP_ACCOUNT_RECOVERY_URL as the browser reads it */
async function unsetRecoveryUrl(page: Page): Promise<void> {
  await page.route('**/__ENV.js*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: `${await response.text()}\ndelete window.__ENV.REACT_APP_ACCOUNT_RECOVERY_URL;`
    });
  });
}

/** `time` (a chain timestamp) and `time` + 30 days, as the page formats them in English */
async function formattedTimes(page: Page, time: string): Promise<{ time: string; deadline: string }> {
  return page.evaluate(
    ([chainTime, periodMs]) => {
      const format = new Intl.DateTimeFormat('en', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      });
      const replacedAt = Date.parse(`${chainTime}Z`);
      return { time: format.format(replacedAt), deadline: format.format(replacedAt + periodMs) };
    },
    [time, RECOVERY_PERIOD_MICROSECONDS / 1000] as const
  );
}

const sequel = ({ deadline }: { deadline: string }) =>
  'If you did not change it, the account may have been taken over. ' +
  `It can be recovered until ${deadline} with the help of its recovery account @${STUB_RECOVERY_ACCOUNT}.`;

/** Opens STUB_ACCOUNT's Change Password page, fills the whole form with `credential` and submits it */
async function submitPasswordChange(page: Page, credential: string) {
  await logInAsStubAccount(page, { loginType: 'keychain', keyType: 'active' });
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);
  await page.getByLabel(PAGE.current_credential).fill(credential);
  await page.getByRole('button', { name: PAGE.click_to_generate_password }).click();
  await page.getByLabel(PAGE.security_notes.confirm_security).check();
  await page.getByRole('button', { name: PAGE.show, exact: true }).click();
  const generated = await page.getByTestId('generated-key-master').innerText();
  await page.getByLabel(PAGE.re_enter_generate_password).fill(generated);
  await page.getByLabel(PAGE.understand_that).check();
  await page.getByLabel(PAGE.i_saved_password).check();
  await page.getByRole('button', { name: PAGE.update_password }).click();
}

function expectNothingTypedSent(typed: string[]): void {
  expect(sent.filter((request) => typed.some((text) => request.includes(text)))).toEqual([]);
}

test.describe('A refused current credential tells about a recent owner key change', () => {
  test("WALLET-OWNER-CHANGE-01 — an old master password is named as deriving the replaced owner key, with the link", async ({
    page
  }) => {
    const changedAt = chainTimeDaysAgo(3);
    ownerHistory = [changedAt];
    await submitPasswordChange(page, STUB_MASTER_PASSWORD);

    await expect(page.getByText(PAGE.errors.wrong_password.replace('{{role}}', 'Owner Key'))).toBeVisible({
      timeout: HYDRATION_TIMEOUT
    });
    const times = await formattedTimes(page, changedAt);
    const notice = page.getByTestId('owner-change-notice');
    await expect(notice.locator('p')).toHaveText(
      [`This was @${STUB_ACCOUNT}'s owner key until ${times.time}. ${sequel(times)}`],
      { timeout: HYDRATION_TIMEOUT }
    );
    const link = notice.getByRole('link', { name: 'Recover the account' });
    await expect(link).toHaveAttribute('href', FIXTURE_ACCOUNT_RECOVERY_URL);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expectNothingTypedSent([STUB_MASTER_PASSWORD, STUB_KEYS.owner.publicKey, STUB_KEYS.owner.wif]);

    // The notice is about the credential it was given for
    await page.getByLabel(PAGE.current_credential).fill(`${STUB_MASTER_PASSWORD}x`);
    await expect(notice).toHaveCount(0);
  });

  test('WALLET-OWNER-CHANGE-02 — a private key that is not the owner key names the change, with no link when the tool is unset', async ({
    page
  }) => {
    const changedAt = chainTimeDaysAgo(3);
    ownerHistory = [changedAt];
    await unsetRecoveryUrl(page);
    await submitPasswordChange(page, STUB_KEYS.active.wif);

    await expect(page.getByText(PAGE.errors.not_owner_key)).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    const times = await formattedTimes(page, changedAt);
    const notice = page.getByTestId('owner-change-notice');
    await expect(notice.locator('p')).toHaveText(
      [`@${STUB_ACCOUNT}'s owner key was changed on ${times.time}. ${sequel(times)}`],
      { timeout: HYDRATION_TIMEOUT }
    );
    await expect(notice.getByRole('link')).toHaveCount(0);
    expectNothingTypedSent([STUB_KEYS.active.wif]);
  });

  test('WALLET-OWNER-CHANGE-03 — without an owner history entry the refusal is as before', async ({ page }) => {
    const read = page.waitForResponse(
      (response) => response.request().postData()?.includes('find_owner_histories') ?? false
    );
    await submitPasswordChange(page, STUB_MASTER_PASSWORD);

    await expect(page.getByText(PAGE.errors.wrong_password.replace('{{role}}', 'Owner Key'))).toBeVisible({
      timeout: HYDRATION_TIMEOUT
    });
    await read;
    await expect(page.getByTestId('owner-change-notice')).toHaveCount(0);
  });
});
