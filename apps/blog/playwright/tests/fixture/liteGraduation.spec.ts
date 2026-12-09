import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import {
  ACCOUNT_APP,
  chainTimeIn,
  configureSigners,
  FOREIGN_SIGNER,
  holdIdentity,
  keyMember,
  mockPasskeyGateway,
  OTHER_DEVICE_KEY,
  openLoginDialog,
  recordSignerRequests,
  relayInfo,
  ROOT_KEY,
  securedIdentity,
  SIGNER,
  SIGNER_KEYS,
  storedIdentity,
  stubSigners,
  TEST_KEYS,
  unsecuredIdentity,
  watchForeignSigner,
  type Authority
} from '../support/litePasskeyContext';

/**
 * Graduating a lite account to a Hive account, and the "Passkey signer" login type, on the
 * `liteSocial` recording (steem-16; its lite profile `lite-smoke-1016`). The gateway's graduation
 * read, `/graduate` and `/l2` are answered in the browser; the signer popup is the stub of the
 * passkey specs (no network in fixture runs).
 *
 *   LITE-GRAD-01 – the upgrade item and the profile with the ledger amount; below the threshold
 *                  disabled with the progress
 *   LITE-GRAD-02 – a full graduation: the link carrying the signer's four keys, signed by the
 *                  passkey root in the same popup, is all /graduate gets; the account read back from
 *                  the chain, the identity marked graduated, the profile and the menu name the account
 *   LITE-GRAD-03 – name_taken, daily_cap, graduation_disabled and creator_balance are named and
 *                  change nothing; a failed link offers Retry link, relayed root-signed through /l2
 *   LITE-GRAD-04 – the Passkey signer sign-in: an account whose posting authority lacks the derived
 *                  key is refused with a message; a matching one has the signer sign the login
 *                  challenge with that key, and the session becomes that account (the fixture app
 *                  signs in client-only; the signed-in header's reads of it are accepted misses)
 *   LITE-GRAD-05 – a gateway that does not graduate: none of it shows
 *   LITE-GRAD-06 – a stored identity whose signer is not configured here: the dialog says so and
 *                  Upgrade opens the configured signer, never the stored one
 *   LITE-GRAD-07 – the chain shows the created account with another owner key: keys_mismatch,
 *                  nothing recorded, no sign-in offered
 *   LITE-GRAD-08 – a second attempt answered not_eligible naming the account created earlier: the
 *                  link is retried for that account, root-signed with the keys
 *   LITE-GRAD-09 – a gateway that does not advertise graduate_v2: graduating says it is switched off
 *                  and neither the signer nor /graduate is asked
 *   LITE-GRAD-10 – an unsecured identity: its own owner key signs the link, the signer gives the keys
 *
 * A vote of the passkey session is not broadcast here: the recording has no post this account can
 * vote on; the signer's `signTransaction` request for the login challenge is what is checked.
 */

const LITE_NAME = 'lite-smoke-1016';
const PROFILE = `/@did:lite:${LITE_NAME}`;
/** A Hive account of the recording (`database_api.find_accounts`) and its posting key. */
const HIVE_ACCOUNT = 'test-gateway-1';
const HIVE_POSTING_KEY = 'STM5QGQyvZHhjSP3Y3qUvEPDJejumn7gSu9XzS8P4RiJY5PXTRxph';

const securedAuthority = (): Authority => ({
  owner: [keyMember(ROOT_KEY, { meta: { kind: 'passkey', signer: SIGNER, label: 'YubiKey 5 Series' } })],
  posting: [
    keyMember(TEST_KEYS.postingPublicKey, {
      expires: chainTimeIn(60),
      meta: { kind: 'device', label: 'Chrome · Linux', signer: SIGNER }
    })
  ]
});

type GraduationView = {
  ok: true;
  name: string;
  eligible: boolean;
  reason: string;
  policy: string;
  rewards_hbd: number;
  threshold_hbd: number | null;
  linked_account: string | null;
};
const eligibleView = (): GraduationView => ({
  ok: true,
  name: LITE_NAME,
  eligible: true,
  reason: 'rewards_reached',
  policy: 'rewards',
  rewards_hbd: 3.5,
  threshold_hbd: 3,
  linked_account: null
});

type GraduateAnswer = { status: number; json: Record<string, unknown> };
type LinkKeys = { owner: string; active: string; posting: string; memo: string };
type LinkArgs = { name: string; account: string; keys: LinkKeys };
type L2Tx = { app: string; operations: { method: string; args: LinkArgs }[]; signatures: string[] };
type GraduateBody = { tx: L2Tx };

/** The signature the stub signer gives every transaction it signs. */
const STUB_SIGNATURE = '1f' + '00'.repeat(64);
/** The four keys the stub signer derives for the new account, as the link carries them. */
const SIGNED_KEYS: LinkKeys = { owner: SIGNER_KEYS[0], active: SIGNER_KEYS[1], posting: SIGNER_KEYS[4], memo: SIGNER_KEYS[3] };
const API_NODE_PORT = '8200';

const singleKey = (key: string) => ({ weight_threshold: 1, account_auths: [], key_auths: [[key, 1]] });
const chainAccount = (name: string, keys: LinkKeys) => ({
  name,
  owner: singleKey(keys.owner),
  active: singleKey(keys.active),
  posting: singleKey(keys.posting),
  memo_key: keys.memo
});

/**
 * Answers `database_api.find_accounts` for the accounts in `chain` (the ones the mocked gateway
 * created); every other read goes on to the recording.
 */
async function serveCreatedAccounts(page: Page, chain: Map<string, LinkKeys>) {
  await page.route(
    (url) => url.hostname === 'localhost' && url.port === API_NODE_PORT,
    (route) => {
      const request = route.request();
      const rpc = (request.method() === 'POST' ? request.postDataJSON() : null) as {
        id?: unknown;
        method?: string;
        params?: { accounts?: string[] };
      } | null;
      const names = rpc?.method === 'database_api.find_accounts' ? (rpc.params?.accounts ?? []) : [];
      const created = names.filter((name) => chain.has(name));
      if (created.length === 0) return route.fallback();
      const accounts = created.map((name) => chainAccount(name, chain.get(name) as LinkKeys));
      return route.fulfill({ json: { jsonrpc: '2.0', id: rpc?.id, result: { accounts } } });
    }
  );
}

/**
 * The gateway of `lite-smoke-1016` (secured unless `authority` says otherwise): `/info` relaying
 * `link` (unless `graduates` is false) and advertising the owner-signed `/graduate` (unless
 * `graduateV2` is false), its authority, its graduation read from `view`, `/graduate` answering
 * `answers` in turn (then success) and `/l2`. An account it creates shows on the chain with the
 * signed link's keys, its owner key replaced by `chainOwner` when given; `chain` holds them. A
 * created account counts as linked once its link was relayed.
 */
async function mockGraduationGateway(
  page: Page,
  view: GraduationView,
  {
    graduates = true,
    graduateV2 = true,
    answers = [] as GraduateAnswer[],
    authority = securedAuthority(),
    chainOwner = undefined as string | undefined
  } = {}
) {
  await mockPasskeyGateway(page, LITE_NAME, authority);
  const info: ReturnType<typeof relayInfo> & { features?: Record<string, boolean> } = relayInfo();
  if (graduates) info.limits.l2.apps[ACCOUNT_APP] = [...(info.limits.l2.apps[ACCOUNT_APP] ?? []), 'link'];
  if (graduateV2) info.features = { graduate_v2: true };
  await page.route('**/api/lite-reply', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: info }) : route.fallback()
  );
  const graduated: GraduateBody[] = [];
  const links: L2Tx[] = [];
  const chain = new Map<string, LinkKeys>();
  await serveCreatedAccounts(page, chain);
  const create = ({ account, keys }: LinkArgs) => chain.set(account, chainOwner ? { ...keys, owner: chainOwner } : keys);
  await page.route('**/api/lite-gateway/names/*/graduation', (route) => route.fulfill({ json: view }));
  await page.route('**/api/lite-gateway/names/*/availability', (route) => {
    const name = decodeURIComponent(route.request().url().split('/names/')[1].split('/')[0]);
    const own = name === LITE_NAME;
    return route.fulfill({
      json: { name, available: !own, lite_grammar_ok: true, l1_grammar_ok: true, lite_taken: own, l1_taken: false }
    });
  });
  await page.route('**/api/lite-gateway/graduate', (route) => {
    const body = route.request().postDataJSON() as GraduateBody;
    graduated.push(body);
    const args = body.tx.operations[0].args;
    const answer = answers.shift();
    if (answer) {
      if (answer.status === 202) create(args);
      return route.fulfill({ status: answer.status, json: answer.json });
    }
    create(args);
    view.linked_account = args.account;
    view.eligible = false;
    return route.fulfill({
      status: 202,
      json: { ok: true, account: args.account, create_trx_id: 'a'.repeat(40), link_trx_id: 'b'.repeat(40), path: 'claimed', keys: args.keys }
    });
  });
  await page.route('**/api/lite-gateway/l2', (route) => {
    const tx = (route.request().postDataJSON() as { tx: L2Tx }).tx;
    if (tx.operations[0]?.method !== 'link') return route.fallback();
    links.push(tx);
    view.linked_account = tx.operations[0].args.account;
    return route.fulfill({ status: 202, json: { ok: true, trx_id: 'c'.repeat(40), gate: 'test-gateway-4', app: tx.app } });
  });
  return { graduated, links, chain };
}

/** The signer requests of a graduation in the popup: the four keys, then the root's signature of the link. */
function expectRootSignedLink(requests: { method: string; params: Record<string, unknown> }[]) {
  expect(requests.map((request) => request.method)).toEqual(['getPublicKeys', 'signL2Transaction']);
  expect(requests[0].params).toEqual({ roles: [0, 1, 4, 3], account: 0 });
  const { transaction, publicKey } = requests[1].params as { transaction: L2Tx; publicKey: string };
  expect(publicKey).toBe(ROOT_KEY);
  expect(transaction.operations).toEqual([{ method: 'link', args: { name: LITE_NAME, account: LITE_NAME, keys: SIGNED_KEYS } }]);
}

async function openMenu(page: Page) {
  await page.getByTestId('lite-identity-button').click();
  return page.getByTestId('lite-identity-menu');
}

/** Opens the graduation dialog from the menu and waits for the lite name to check as available. */
async function openGraduation(page: Page) {
  const menu = await openMenu(page);
  await menu.getByTestId('lite-identity-upgrade').click();
  const dialog = page.getByTestId('lite-graduation-dialog');
  await expect(dialog.getByTestId('lite-graduation-name')).toHaveValue(LITE_NAME);
  await expect(dialog.getByTestId('lite-graduation-name-state')).toHaveAttribute('data-state', 'available');
  return dialog;
}

const storedBinding = (page: Page, account: string) =>
  page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { value: unknown }).value : null;
  }, `passkey-signer-${account}`);

test.use({ fixtureTestName: 'liteSocial' });

test.describe('Lite account graduation (fixture-based, mocked gateway and signer)', () => {
  test('LITE-GRAD-01: the upgrade shows the ledger amount; below the threshold it is disabled with the progress', async ({
    page
  }) => {
    await holdIdentity(page, securedIdentity(LITE_NAME, chainTimeIn(60)));
    const view = { ...eligibleView(), eligible: false, reason: 'below_threshold', rewards_hbd: 1.25 };
    await mockGraduationGateway(page, view);
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('lite-profile-upgrade-amount')).toHaveText('1.250 of 3.000 HBD earned (41%)');
    await expect(page.getByTestId('lite-profile-upgrade-button')).toBeDisabled();
    let menu = await openMenu(page);
    const item = menu.getByTestId('lite-identity-upgrade');
    await expect(item).toHaveAttribute('data-disabled', '');
    await expect(item.getByTestId('lite-identity-upgrade-amount')).toHaveText('1.250 of 3.000 HBD earned (41%)');
    await page.keyboard.press('Escape');

    Object.assign(view, eligibleView());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('lite-profile-upgrade-button')).toBeEnabled();
    menu = await openMenu(page);
    await expect(menu.getByTestId('lite-identity-upgrade')).not.toHaveAttribute('data-disabled', '');
    await expect(menu.getByTestId('lite-identity-upgrade-amount')).toHaveText('3.500 HBD earned, 3.000 HBD needed');
  });

  test('LITE-GRAD-02: a full graduation creates the account with the signer\'s keys and marks the identity', async ({
    page,
    context
  }) => {
    await configureSigners(page, [SIGNER]);
    await stubSigners(context);
    const requests = await recordSignerRequests(context);
    await holdIdentity(page, securedIdentity(LITE_NAME, chainTimeIn(60)));
    const gateway = await mockGraduationGateway(page, eligibleView());
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const dialog = await openGraduation(page);
    const popup = page.waitForEvent('popup');
    await dialog.getByTestId('lite-graduation-confirm').click();
    expect((await popup).url()).toBe(`${SIGNER}/sign/`);
    const outcome = dialog.getByTestId('lite-graduation-outcome');
    await expect(outcome).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
    await expect(dialog.getByTestId('lite-graduation-step-linking')).toHaveAttribute('data-status', 'done');

    expectRootSignedLink(requests);
    expect(gateway.graduated).toHaveLength(1);
    expect(Object.keys(gateway.graduated[0])).toEqual(['tx']);
    const { tx } = gateway.graduated[0];
    expect(tx.app).toBe(ACCOUNT_APP);
    expect(tx.operations).toEqual([{ method: 'link', args: { name: LITE_NAME, account: LITE_NAME, keys: SIGNED_KEYS } }]);
    expect(tx.signatures).toEqual([STUB_SIGNATURE]);
    expect(await storedIdentity(page)).toMatchObject({ name: LITE_NAME, graduated: LITE_NAME, secured: true });
    expect(await storedBinding(page, LITE_NAME)).toEqual({ origin: SIGNER, publicKey: SIGNER_KEYS[4] });
    await expect(dialog.getByTestId('lite-graduation-sign-in')).toHaveText(`Sign in as @${LITE_NAME}`);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('lite-profile-graduated-link')).toHaveAttribute('href', `/@${LITE_NAME}`);
    const menu = await openMenu(page);
    await expect(menu.getByTestId('lite-identity-graduated')).toContainText(`Now @${LITE_NAME}`);
    await expect(menu.getByTestId('lite-identity-sign-in-as')).toContainText(`Sign in as @${LITE_NAME}`);
    await expect(menu.getByTestId('lite-identity-upgrade')).toHaveCount(0);
  });

  test('LITE-GRAD-03: refusals are named and change nothing; a failed link is retried through /l2', async ({
    page,
    context
  }) => {
    await configureSigners(page, [SIGNER]);
    await stubSigners(context);
    await holdIdentity(page, securedIdentity(LITE_NAME, chainTimeIn(60)));
    const refusals: [string, number, string][] = [
      ['name_taken', 409, 'This name was taken in the meantime.'],
      ['daily_cap', 429, 'The gateway has created all the accounts it can today.'],
      ['graduation_disabled', 503, 'Upgrades are switched off on this gateway right now.'],
      ['creator_balance', 503, 'The gateway cannot pay for new accounts right now.']
    ];
    const answers: GraduateAnswer[] = refusals.map(([code, status]) => ({ status, json: { ok: false, code, message: code } }));
    answers.push({
      status: 202,
      json: { ok: true, account: LITE_NAME, create_trx_id: 'a'.repeat(40), link_trx_id: null, path: 'paid', keys: SIGNED_KEYS }
    });
    const gateway = await mockGraduationGateway(page, eligibleView(), { answers });
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const dialog = await openGraduation(page);
    for (const [, , message] of refusals) {
      await dialog.getByTestId('lite-graduation-confirm').click();
      await expect(dialog.getByTestId('lite-graduation-error')).toContainText(message, { timeout: 30_000 });
      expect(await storedIdentity(page)).not.toHaveProperty('graduated');
      expect(await storedBinding(page, LITE_NAME)).toBeNull();
    }
    expect(gateway.graduated).toHaveLength(refusals.length);

    await dialog.getByTestId('lite-graduation-confirm').click();
    const outcome = dialog.getByTestId('lite-graduation-outcome');
    await expect(outcome).toHaveAttribute('data-phase', 'link_failed', { timeout: 30_000 });
    await expect(dialog.getByTestId('lite-graduation-step-linking')).toHaveAttribute('data-status', 'failed');
    expect(await storedIdentity(page)).toMatchObject({ graduated: LITE_NAME });
    expect(gateway.links).toEqual([]);

    await dialog.getByTestId('lite-graduation-retry-link').click();
    await expect(outcome).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
    expect(gateway.links).toHaveLength(1);
    expect(gateway.links[0].operations).toEqual([{ method: 'link', args: { name: LITE_NAME, account: LITE_NAME, keys: SIGNED_KEYS } }]);
    expect(gateway.links[0].signatures).toEqual([STUB_SIGNATURE]);
    expect(gateway.graduated).toHaveLength(refusals.length + 1);
  });

  test('LITE-GRAD-04: the Passkey signer sign-in refuses a key off the posting authority and signs with a matching one', async ({
    page,
    context
  }) => {
    await configureSigners(page, [SIGNER]);
    await stubSigners(context);
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const login = await openLoginDialog(page);
    await login.getByTestId('other-sign-in-options-button').click();
    await login.getByTestId('passkey-signer-button').click();
    await login.getByTestId('passkey-signin-username').fill(HIVE_ACCOUNT);
    await login.getByTestId('passkey-signin-find').click();
    await expect(login.getByTestId('passkey-signin-error')).toContainText(
      "The key your passkey signer derives is not on this account's posting authority",
      { timeout: 30_000 }
    );
    expect(await storedBinding(page, HIVE_ACCOUNT)).toBeNull();

    await context.unrouteAll();
    await stubSigners(context, { kind: 'answer', keys: { 4: HIVE_POSTING_KEY } });
    const requests = await recordSignerRequests(context);
    await login.getByTestId('passkey-signin-find').click();
    await expect(login.getByTestId('passkey-signin-found')).toContainText(`@${HIVE_ACCOUNT}`, { timeout: 30_000 });
    expect(await storedBinding(page, HIVE_ACCOUNT)).toEqual({ origin: SIGNER, publicKey: HIVE_POSTING_KEY });
    expect(requests.map((request) => [request.method, request.params])).toEqual([['getPublicKeys', { roles: [4], account: 0 }]]);

    await login.getByTestId('passkey-signin-submit').click();
    await expect.poll(() => requests.length, { timeout: 30_000 }).toBe(2);
    const { method, params } = requests[1];
    expect(method).toBe('signTransaction');
    expect(params.publicKey).toBe(HIVE_POSTING_KEY);
    const transaction = params.transaction as { operations: { type: string; value: { id: string; required_posting_auths: string[] } }[] };
    expect(transaction.operations[0].value).toMatchObject({ id: 'denser_passkey', required_posting_auths: [HIVE_ACCOUNT] });
    await expect
      .poll(() => page.evaluate(() => JSON.parse(window.localStorage.getItem('user') || '{}')), { timeout: 30_000 })
      .toMatchObject({ isLoggedIn: true, username: HIVE_ACCOUNT, loginType: 'passkey', keyType: 'posting' });
    await expect(page.getByTestId('login-btn')).toBeHidden();
  });

  test('LITE-GRAD-05: a gateway that does not graduate shows none of it', async ({ page }) => {
    await holdIdentity(page, securedIdentity(LITE_NAME, chainTimeIn(60)));
    let asked = false;
    await mockGraduationGateway(page, eligibleView(), { graduates: false });
    await page.route('**/api/lite-gateway/names/*/graduation', (route) => {
      asked = true;
      return route.fulfill({ json: eligibleView() });
    });
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const menu = await openMenu(page);
    await expect(menu.getByTestId('lite-identity-forget')).toBeVisible();
    await expect(menu.getByTestId('lite-identity-upgrade')).toHaveCount(0);
    await expect(menu.getByTestId('lite-identity-graduated')).toHaveCount(0);
    await expect(page.getByTestId('lite-profile-upgrade')).toHaveCount(0);
    expect(asked).toBe(false);
  });

  test('LITE-GRAD-06: a stored signer not configured here is not opened; the configured one is', async ({
    page,
    context
  }) => {
    await configureSigners(page, [SIGNER]);
    await stubSigners(context);
    const foreign = await watchForeignSigner(context);
    await holdIdentity(page, { ...securedIdentity(LITE_NAME, chainTimeIn(60)), signer: FOREIGN_SIGNER });
    await mockGraduationGateway(page, eligibleView());
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const dialog = await openGraduation(page);
    await expect(dialog.getByTestId('lite-signer-not-configured')).toContainText('evil.example');
    const popup = page.waitForEvent('popup');
    await dialog.getByTestId('lite-graduation-confirm').click();
    expect((await popup).url()).toBe(`${SIGNER}/sign/`);
    await expect(dialog.getByTestId('lite-graduation-outcome')).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
    expect(await storedIdentity(page)).toMatchObject({ graduated: LITE_NAME, signer: SIGNER });
    expect(await storedBinding(page, LITE_NAME)).toEqual({ origin: SIGNER, publicKey: SIGNER_KEYS[4] });
    expect(foreign).toEqual([]);
  });

  test('LITE-GRAD-07: an account the chain shows with another owner key is named and recorded nowhere', async ({
    page,
    context
  }) => {
    await configureSigners(page, [SIGNER]);
    await stubSigners(context);
    await holdIdentity(page, securedIdentity(LITE_NAME, chainTimeIn(60)));
    const gateway = await mockGraduationGateway(page, eligibleView(), { chainOwner: OTHER_DEVICE_KEY });
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const dialog = await openGraduation(page);
    await dialog.getByTestId('lite-graduation-confirm').click();
    const outcome = dialog.getByTestId('lite-graduation-outcome');
    await expect(outcome).toHaveAttribute('data-phase', 'verify_failed', { timeout: 30_000 });
    await expect(dialog.getByTestId('lite-graduation-error')).toContainText(
      `The chain does not show @${LITE_NAME} with the keys you signed for`
    );
    expect(gateway.graduated).toHaveLength(1);
    expect(await storedIdentity(page)).not.toHaveProperty('graduated');
    expect(await storedBinding(page, LITE_NAME)).toBeNull();
    await expect(dialog.getByTestId('lite-graduation-sign-in')).toHaveCount(0);
    await expect(dialog.getByTestId('lite-graduation-retry-link')).toHaveCount(0);
  });

  test('LITE-GRAD-08: a second attempt answered not_eligible with the account retries its link', async ({ page, context }) => {
    await configureSigners(page, [SIGNER]);
    await stubSigners(context);
    await holdIdentity(page, securedIdentity(LITE_NAME, chainTimeIn(60)));
    const answers: GraduateAnswer[] = [
      { status: 403, json: { ok: false, code: 'not_eligible', message: 'already created', account: LITE_NAME } }
    ];
    const gateway = await mockGraduationGateway(page, eligibleView(), { answers });
    gateway.chain.set(LITE_NAME, SIGNED_KEYS);
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const dialog = await openGraduation(page);
    await dialog.getByTestId('lite-graduation-confirm').click();
    const outcome = dialog.getByTestId('lite-graduation-outcome');
    await expect(outcome).toHaveAttribute('data-phase', 'link_failed', { timeout: 30_000 });
    await expect(dialog.getByTestId('lite-graduation-account-link')).toHaveText(`@${LITE_NAME}`);
    expect(await storedIdentity(page)).not.toHaveProperty('graduated');

    const requests = await recordSignerRequests(context);
    const popup = page.waitForEvent('popup');
    await dialog.getByTestId('lite-graduation-retry-link').click();
    expect((await popup).url()).toBe(`${SIGNER}/sign/`);
    await expect(outcome).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
    expectRootSignedLink(requests);
    expect(gateway.links).toHaveLength(1);
    expect(gateway.links[0].operations).toEqual([{ method: 'link', args: { name: LITE_NAME, account: LITE_NAME, keys: SIGNED_KEYS } }]);
    expect(gateway.links[0].signatures).toEqual([STUB_SIGNATURE]);
    expect(await storedIdentity(page)).toMatchObject({ graduated: LITE_NAME });
  });

  test('LITE-GRAD-09: a gateway without the owner-signed graduation says it is switched off and is not asked', async ({
    page,
    context
  }) => {
    await configureSigners(page, [SIGNER]);
    const opened = await stubSigners(context);
    await holdIdentity(page, securedIdentity(LITE_NAME, chainTimeIn(60)));
    const gateway = await mockGraduationGateway(page, eligibleView(), { graduateV2: false });
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const dialog = await openGraduation(page);
    await dialog.getByTestId('lite-graduation-confirm').click();
    await expect(dialog.getByTestId('lite-graduation-error')).toContainText('Upgrades are switched off on this gateway right now.');
    expect(gateway.graduated).toEqual([]);
    expect(opened).toEqual([]);
  });

  test('LITE-GRAD-10: an unsecured identity signs the link with its own owner key', async ({ page, context }) => {
    await configureSigners(page, [SIGNER]);
    await stubSigners(context);
    const requests = await recordSignerRequests(context);
    await holdIdentity(page, unsecuredIdentity(LITE_NAME));
    const authority = { owner: [keyMember(TEST_KEYS.ownerPublicKey)], posting: [keyMember(TEST_KEYS.postingPublicKey)] };
    const gateway = await mockGraduationGateway(page, eligibleView(), { authority });
    await page.goto(PROFILE, { waitUntil: 'domcontentloaded' });

    const dialog = await openGraduation(page);
    await dialog.getByTestId('lite-graduation-confirm').click();
    await expect(dialog.getByTestId('lite-graduation-outcome')).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
    expect(requests.map((request) => request.method)).toEqual(['getPublicKeys']);
    expect(gateway.graduated).toHaveLength(1);
    const { tx } = gateway.graduated[0];
    expect(tx.operations).toEqual([{ method: 'link', args: { name: LITE_NAME, account: LITE_NAME, keys: SIGNED_KEYS } }]);
    expect(tx.signatures).toHaveLength(1);
    expect(tx.signatures[0]).not.toBe(STUB_SIGNATURE);
    expect(await storedIdentity(page)).toMatchObject({ graduated: LITE_NAME, secured: false });
  });
});
