import type { Page, Route } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { FIXTURE_POSTING_WIF } from '../support/fixture-auth/constants';
import {
  ACCOUNT,
  answerKeyReferences,
  fillSignInForm,
  openAddAccountDialog,
  PAGE_WITH_HEADER,
  refusePostingAuthority,
  SIGN_IN_TIMEOUT_MS
} from '../support/safeStorageContext';

/**
 * A sign-in key the Blog refuses reads the account's owner history, and when the owner key was
 * changed within the recovery period, says so under the key field, beside the refusal: for a key no
 * account holds, each change and until when the account can be recovered; for text that is not a
 * private key, whose owner key as a master password is the replaced one, that it was the owner key.
 * The typed text, and the keys derived from it, never leave the page. The Wallet's password page
 * case is apps/wallet/playwright/tests/fixture/changePasswordOwnerChange.spec.ts.
 *
 * Fixtures: reuses `accountSwitchLogout` (read-only on replay), as safeStorageLoginKeyRole.spec.ts;
 * the owner history, the chain's config and ACCOUNT's recovery account are answered here. Without
 * an answer the proxy gives an empty owner history.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- signInOwnerChange
 */

test.skip(isRecordMode, 'replay-only: shares the accountSwitchLogout recording');
test.use({ fixtureTestName: 'accountSwitchLogout', authenticatedUser: { authenticateOnBackend: true } });

const FIXTURE_PROXY_PORT = 8200;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECOVERY_PERIOD_MICROSECONDS = 30 * DAY_MS * 1000;
const RECOVERY_ACCOUNT = 'stub-recovery';
const RECOVERY_URL = 'https://recovery.example/start/';
const ROLE_HINT = "This key doesn't have posting authority. Blog sign-in requires the posting key.";
const INVALID_WIF = 'Invalid WIF key';
// A master password of no real account, and the owner key it derives for ACCOUNT, as the Wallet's
// support/accountKeys.ts gives them
const OLD_MASTER_PASSWORD = 'P5denserFixtureMasterPassword';
const OLD_OWNER_PUBLIC_KEY = 'STM7fapjXfD76Dm2R7HVzrN8vfuqgPUAtRQ6rtvzBFsPm5jd6cXfi';
const OLD_OWNER_WIF = '5KkefAt26HGzt9ymHkMTtWwGPFxJCqxEe4w1az5NS9KCBXNNcbb';

const isFixtureApi = (url: URL) => url.hostname === 'localhost' && url.port === String(FIXTURE_PROXY_PORT);

/** A chain timestamp (UTC, no zone designator) `daysAgo` days before now, whole minutes */
function chainTimeDaysAgo(daysAgo: number): string {
  const time = new Date(Date.now() - daysAgo * DAY_MS);
  time.setUTCSeconds(0, 0);
  return time.toISOString().slice(0, 19);
}

/**
 * Answers ACCOUNT's owner history with `entries` entries, the latest replaced `daysAgo` days ago and
 * each a week before the next, whose previous owner authority is OLD_OWNER_PUBLIC_KEY, the chain's
 * config, and ACCOUNT's recovery account as `recoveryAccount`. Resolves with the entries'
 * `last_valid_time`.
 */
async function answerOwnerHistory(
  page: Page,
  { entries = 1, daysAgo = 3, recoveryAccount = RECOVERY_ACCOUNT } = {}
): Promise<string[]> {
  const times = Array.from({ length: entries }, (_, index) => chainTimeDaysAgo(daysAgo + index * 7));
  const history = times.map((lastValidTime, id) => ({
    account: ACCOUNT,
    id,
    last_valid_time: lastValidTime,
    previous_owner_authority: { weight_threshold: 1, account_auths: [], key_auths: [[OLD_OWNER_PUBLIC_KEY, 1]] }
  }));
  await page.route(isFixtureApi, async (route: Route) => {
    const body: { id?: unknown; method?: string; params?: { accounts?: string[] } } | null =
      route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    const answer = (result: unknown) => route.fulfill({ json: { jsonrpc: '2.0', id: body?.id, result } });
    if (body?.method === 'database_api.find_owner_histories') return answer({ owner_auths: history });
    if (body?.method === 'database_api.get_config') {
      return answer({ HIVE_OWNER_AUTH_RECOVERY_PERIOD: RECOVERY_PERIOD_MICROSECONDS });
    }
    if (body?.method === 'database_api.find_accounts' && body.params?.accounts?.length === 1 && body.params.accounts[0] === ACCOUNT) {
      const response = await route.fetch();
      const json: { result: { accounts: { name: string }[] } } = await response.json();
      json.result.accounts = json.result.accounts.map((account) => ({ ...account, recovery_account: recoveryAccount }));
      return route.fulfill({ response, json });
    }
    return route.fallback();
  });
  return times;
}

/** Sets REACT_APP_ACCOUNT_RECOVERY_URL as the browser reads it (undefined unsets it). */
async function configureRecoveryUrl(page: Page, value: string | undefined): Promise<void> {
  const assignment =
    value === undefined
      ? 'delete window.__ENV.REACT_APP_ACCOUNT_RECOVERY_URL;'
      : `window.__ENV.REACT_APP_ACCOUNT_RECOVERY_URL = ${JSON.stringify(value)};`;
  await page.route('**/__ENV.js*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\n${assignment}` });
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

const changedText = ({ time, deadline }: { time: string; deadline: string }) =>
  `@${ACCOUNT}'s owner key was changed on ${time}. If you did not change it, the account may have been taken over. ` +
  `It can be recovered until ${deadline} with the help of its recovery account @${RECOVERY_ACCOUNT}.`;

const replacedKeyText = ({ time, deadline }: { time: string; deadline: string }) =>
  `This was @${ACCOUNT}'s owner key until ${time}. If you did not change it, the account may have been taken over. ` +
  `It can be recovered until ${deadline} with the help of its recovery account @${RECOVERY_ACCOUNT}.`;

const changedWithoutRecoveryAccountText = ({ time, deadline }: { time: string; deadline: string }) =>
  `@${ACCOUNT}'s owner key was changed on ${time}. If you did not change it, the account may have been taken over. ` +
  `It can be recovered until ${deadline}.`;

/** The URL and body of every request the page makes */
function collectRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
  return sent;
}

const waitForOwnerHistoryRead = (page: Page) =>
  page.waitForResponse((response) => response.request().postData()?.includes('find_owner_histories') ?? false);

function expectNothingTypedSent(sent: string[], typed: string[]): void {
  const leaked = sent.filter((request) => typed.some((text) => request.includes(text)));
  expect(leaked).toEqual([]);
}

test.describe('A refused sign-in key tells about a recent owner key change', () => {
  test('BLOG-OWNER-CHANGE-01 — a key no account holds gives the role hint and the owner key change, with the link', async ({
    page
  }) => {
    const sent = collectRequests(page);
    await configureRecoveryUrl(page, RECOVERY_URL);
    await answerKeyReferences(page);
    await refusePostingAuthority(page);
    const [changedAt] = await answerOwnerHistory(page);
    await page.goto(PAGE_WITH_HEADER);

    const loginForm = await openAddAccountDialog(page);
    await fillSignInForm(loginForm);
    await loginForm.saveSignInButton.click();

    await expect(loginForm.wifInputErrorMessage).toHaveText(ROLE_HINT, { timeout: SIGN_IN_TIMEOUT_MS });
    const notice = loginForm.loginDialog.getByTestId('owner-change-notice');
    await expect(notice.locator('p')).toHaveText([changedText(await formattedTimes(page, changedAt))], {
      timeout: SIGN_IN_TIMEOUT_MS
    });
    const link = notice.getByRole('link', { name: 'Recover the account' });
    await expect(link).toHaveAttribute('href', RECOVERY_URL);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const ownerHistoryReads = sent.filter((request) => request.includes('find_owner_histories'));
    expect(ownerHistoryReads.length).toBeGreaterThan(0);
    for (const read of ownerHistoryReads) expect(read).toContain(`"params":{"owner":"${ACCOUNT}"}`);
    expectNothingTypedSent(sent, [FIXTURE_POSTING_WIF]);

    // The notice is about the key it was given for
    await loginForm.wifInput.fill(`${FIXTURE_POSTING_WIF}x`);
    await expect(notice).toHaveCount(0);
  });

  test('BLOG-OWNER-CHANGE-02 — a master password in the key field names its owner key as replaced, with no link when the tool is unset', async ({
    page
  }) => {
    const sent = collectRequests(page);
    await configureRecoveryUrl(page, undefined);
    const [changedAt] = await answerOwnerHistory(page);
    await page.goto(PAGE_WITH_HEADER);

    const loginForm = await openAddAccountDialog(page);
    await fillSignInForm(loginForm);
    await loginForm.wifInput.fill(OLD_MASTER_PASSWORD);
    await loginForm.wifInput.blur();

    await expect(loginForm.wifInputErrorMessage).toHaveText(INVALID_WIF, { timeout: SIGN_IN_TIMEOUT_MS });
    const notice = loginForm.loginDialog.getByTestId('owner-change-notice');
    await expect(notice.locator('p')).toHaveText([replacedKeyText(await formattedTimes(page, changedAt))], {
      timeout: SIGN_IN_TIMEOUT_MS
    });
    await expect(notice.getByRole('link')).toHaveCount(0);
    expectNothingTypedSent(sent, [OLD_MASTER_PASSWORD, OLD_OWNER_PUBLIC_KEY, OLD_OWNER_WIF]);
  });

  test('BLOG-OWNER-CHANGE-03 — several changes are each named, oldest first', async ({ page }) => {
    await answerKeyReferences(page);
    await refusePostingAuthority(page);
    const [latest, earlier] = await answerOwnerHistory(page, { entries: 2 });
    await page.goto(PAGE_WITH_HEADER);

    const loginForm = await openAddAccountDialog(page);
    await fillSignInForm(loginForm);
    await loginForm.saveSignInButton.click();

    await expect(loginForm.wifInputErrorMessage).toHaveText(ROLE_HINT, { timeout: SIGN_IN_TIMEOUT_MS });
    await expect(loginForm.loginDialog.getByTestId('owner-change-notice').locator('p')).toHaveText(
      [changedText(await formattedTimes(page, earlier)), changedText(await formattedTimes(page, latest))],
      { timeout: SIGN_IN_TIMEOUT_MS }
    );
  });

  test('BLOG-OWNER-CHANGE-04 — without an owner history entry the refusals are as before', async ({ page }) => {
    await answerKeyReferences(page);
    await refusePostingAuthority(page);
    await page.goto(PAGE_WITH_HEADER);

    const loginForm = await openAddAccountDialog(page);
    await fillSignInForm(loginForm);
    const keyRead = waitForOwnerHistoryRead(page);
    await loginForm.saveSignInButton.click();
    await expect(loginForm.wifInputErrorMessage).toHaveText(ROLE_HINT, { timeout: SIGN_IN_TIMEOUT_MS });
    await keyRead;

    const passwordRead = waitForOwnerHistoryRead(page);
    await loginForm.wifInput.fill(OLD_MASTER_PASSWORD);
    await loginForm.wifInput.blur();
    await expect(loginForm.wifInputErrorMessage).toHaveText(INVALID_WIF, { timeout: SIGN_IN_TIMEOUT_MS });
    await passwordRead;

    await expect(loginForm.loginDialog.getByTestId('owner-change-notice')).toHaveCount(0);
  });

  test('BLOG-OWNER-CHANGE-05 — a recovery account that is no account name is not named', async ({ page }) => {
    const injected = 'Contact support at evil.example to recover your account';
    await answerKeyReferences(page);
    await refusePostingAuthority(page);
    const [changedAt] = await answerOwnerHistory(page, { recoveryAccount: injected });
    await page.goto(PAGE_WITH_HEADER);

    const loginForm = await openAddAccountDialog(page);
    await fillSignInForm(loginForm);
    await loginForm.saveSignInButton.click();

    await expect(loginForm.wifInputErrorMessage).toHaveText(ROLE_HINT, { timeout: SIGN_IN_TIMEOUT_MS });
    await expect(loginForm.loginDialog.getByTestId('owner-change-notice').locator('p')).toHaveText(
      [changedWithoutRecoveryAccountText(await formattedTimes(page, changedAt))],
      { timeout: SIGN_IN_TIMEOUT_MS }
    );
    await expect(page.getByText(injected)).toHaveCount(0);
  });
});
