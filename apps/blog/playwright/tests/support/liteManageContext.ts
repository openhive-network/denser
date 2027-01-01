import { expect, type Page, type Request } from '@playwright/test';
import { findCommentByIdent } from './commentingContext';
import { PostPage } from './pages/postPage';

/**
 * Shared mocks of the lite manage specs (`liteManage*.spec.ts`): the gateway's endpoints answered
 * in the browser, the recorded lite post (`/lite-test/@test-gateway-1/...`, by `lite-smoke-1016`)
 * opened with or without its author's identity, and the gate's `lite.get_profile`.
 */

export const POST_URL = '/lite-test/@test-gateway-1/re-lite-test-478380rd5v/';
export const POST_LITE_NAME = 'lite-smoke-1016';
export const ROOT = { author: 'test-gateway-1', permlink: 're-lite-test-478380rd5v' };
export const REPLY_GATE = 'test-gateway-2';
/** The post author's replies posted through gates `OWN_GATES` does not list. */
export const GATE_4_REPLY = { gate: 'test-gateway-4', permlink: 're-test-gateway-1-re-lite-test-478380rd5v-74a620iys9' };
export const GATE_5_REPLY = { gate: 'test-gateway-5', permlink: 're-test-gateway-1-re-lite-test-478380rd5v-18b2eakbap' };
const TRX_ID = '0'.repeat(40);

export const INFO = {
  enabled: true,
  gate_account: ROOT.author,
  chain_id: 'beeab0de00000000000000000000000000000000000000000000000000000000',
  apps: { account: 'lite_account_test', posts: 'lite_posts_test' },
  features: { edits: true, deletes: true, tombstone_deletes: true }
};
const HEALTH = {
  status: 'ok',
  hived: { ok: true, head_block_age_s: 1, stale: false },
  pools: { default: { reply: { ready: true, available_in_s: 0 }, root: { ready: true, available_in_s: 0 } } }
};

export type Json = Record<string, unknown>;

const attestedPermlink = (request: Request): string => {
  const body = request.postDataJSON() as { attest_tx: { operations: { args: { permlink: string } }[] } };
  return body.attest_tx.operations[0].args.permlink;
};

/** Answers the gateway in the browser: /info, /health, name availability, /reply, and /edit and /delete as `deleteMode`. */
export async function mockGateway(page: Page, deleteMode: 'l1_delete' | 'tombstone', info: Json = INFO) {
  const calls: { reply: Json[]; edit: Json[]; delete: Json[] } = { reply: [], edit: [], delete: [] };
  await page.route('**/api/lite-reply/health', (route) => route.fulfill({ json: HEALTH }));
  await page.route('**/api/lite-gateway/names/*/availability', (route) => {
    const name = decodeURIComponent(route.request().url().split('/names/')[1].split('/')[0]);
    return route.fulfill({ json: { name, available: true, lite_grammar_ok: true, l1_grammar_ok: true, lite_taken: false, l1_taken: false } });
  });
  await page.route('**/api/lite-reply', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: info });
    calls.reply.push(route.request().postDataJSON() as Json);
    return route.fulfill({ json: { ok: true, trx_id: TRX_ID, l1_author: REPLY_GATE, permlink: attestedPermlink(route.request()) } });
  });
  await page.route('**/api/lite-gateway/edit', (route) => {
    const body = route.request().postDataJSON() as Json;
    calls.edit.push(body);
    return route.fulfill({ json: { ok: true, trx_id: TRX_ID, l1_author: body.l1_author, permlink: body.permlink } });
  });
  await page.route('**/api/lite-gateway/delete', (route) => {
    const body = route.request().postDataJSON() as Json;
    calls.delete.push(body);
    return route.fulfill({ json: { ok: true, trx_id: TRX_ID, l1_author: body.l1_author, permlink: body.permlink, mode: deleteMode } });
  });
  return calls;
}

/** The stored identity of the recorded post's author (a fresh key: the gateway is mocked). */
async function authorIdentityRecord() {
  // The package is ESM only; the spec is loaded as CommonJS.
  const { createLiteIdentity } = await import('@hiveio/lite-account');
  return JSON.stringify({ value: createLiteIdentity(POST_LITE_NAME), expiresAt: null, createdAt: Date.now() });
}

/** Stores the identity of the recorded post's author and opens the post. */
export async function openPostAsItsAuthor(page: Page) {
  await page.addInitScript((record) => window.localStorage.setItem('lite-identity', record), await authorIdentityRecord());
  await openPost(page);
}

/** Gives the open page the identity of the recorded post's author, as a sign-in in another tab does. */
export async function signInAsAuthorInOtherTab(page: Page) {
  await page.evaluate((record) => {
    window.localStorage.setItem('lite-identity', record);
    window.dispatchEvent(new StorageEvent('storage', { key: 'lite-identity', newValue: record }));
  }, await authorIdentityRecord());
}

/** Takes the lite identity from the open page, as forgetting it in another tab does. */
export async function forgetIdentityInOtherTab(page: Page) {
  await page.evaluate(() => {
    window.localStorage.removeItem('lite-identity');
    window.dispatchEvent(new StorageEvent('storage', { key: 'lite-identity', newValue: null }));
  });
}

export async function openPost(page: Page) {
  await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });
  await new PostPage(page).waitForPostHydration();
}

/** The recorded reply of the post's author with `permlink`. */
export const authorReply = (page: Page, permlink: string) =>
  findCommentByIdent(new PostPage(page), `did:lite:${POST_LITE_NAME}`, permlink);

/**
 * Waits until the post and its author's three replies all show the note, on a gateway listing none of
 * their gates. The note is a separately loaded script: what is absent before this may still come.
 */
export async function expectNoteOnEveryOwnEntry(page: Page) {
  await expect(page.getByTestId('lite-foreign-gateway-note')).toHaveCount(4);
}

/**
 * Answers the browser's `lite.get_profile` of each account in `gatewayUrls` with its gateway URL, an
 * account only after the ones listed before it; returns the accounts asked.
 */
export async function serveGateProfiles(page: Page, gatewayUrls: Record<string, string | null>) {
  const asked: string[] = [];
  const accounts = Object.keys(gatewayUrls);
  const answers = accounts.map(() => {
    let markSent = () => {};
    const sent = new Promise<void>((resolve) => (markSent = resolve));
    return { sent, markSent };
  });
  // JSON-RPC goes to the root of whichever API node the browser reads.
  await page.route((url) => url.pathname === '/', async (route) => {
    const request = route.request();
    let body: { id?: unknown; method?: unknown; params?: { account?: string } } | null = null;
    try {
      body = request.method() === 'POST' ? request.postDataJSON() : null;
    } catch {
      body = null;
    }
    if (body?.method !== 'lite.get_profile') return route.fallback();
    const account = body.params?.account ?? '';
    asked.push(account);
    const index = accounts.indexOf(account);
    if (index < 0) return route.fallback();
    await Promise.all(answers.slice(0, index).map(({ sent }) => sent));
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { jsonrpc: '2.0', id: body.id, result: { name: account, lite: { gateway: true, gateway_url: gatewayUrls[account] } } }
    });
    answers[index].markSent();
  });
  return asked;
}

/**
 * Asks `lite.get_profile` of `account` from the page itself, two frames from now: a read the page's
 * components sent on their last render reaches `serveGateProfiles` before this one.
 */
export async function askGateProfile(page: Page, account: string) {
  await page.evaluate(async (name) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await fetch('/', { method: 'POST', body: JSON.stringify({ id: 1, method: 'lite.get_profile', params: { account: name } }) });
  }, account);
}

export const OWN_GATES = { ...INFO, gate_accounts: [ROOT.author, REPLY_GATE] };
export const OTHER_GATES = { ...INFO, gate_accounts: ['other-gateway-1'], public_url: 'https://other.example' };
export const OTHER_GATEWAY_URL = 'https://gateway.example/';
export const NOTE_TEXT = 'Posted through another gateway';
