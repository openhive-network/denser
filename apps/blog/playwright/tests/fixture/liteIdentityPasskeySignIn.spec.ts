import type { Page } from '@playwright/test';
import { openReplyEditor } from '../support/commentingContext';
import { test, expect } from '../support/fixture-proxy-test';
import {
  FOREIGN_SIGNER,
  holdIdentity,
  keyMember,
  mockPasskeyGateway,
  openLoginDialog,
  OTHER_DEVICE_KEY,
  ROOT_KEY,
  SIGNER,
  storedIdentity,
  stubSigners,
  unsecuredIdentity,
  watchForeignSigner,
  YUBIKEY,
  type Authority
} from '../support/litePasskeyContext';

/**
 * Signing in to a passkey-secured lite account on another device, on the `litePost` recording
 * (its post takes a guest reply). The gateway's authority read, `/l2` and `/reply` are answered
 * in the browser; the signer popup is a stub speaking the hive-passkey-signer protocol.
 *
 *   LITE-ID-03 – a fresh browser enters the name, sees the account's other device listed, the root
 *                signs a new posting key in the signer named by the account's root; the browser ends with that key only (a current
 *                posting member, 90 days, `kind: device`, labelled from "This browser's key"), the
 *                passkey's member is untouched, the result names the signer's authenticator, and
 *                it replies as the account
 *   LITE-ID-09 – a guest's first reply prompts, without blocking, to secure the new lite account;
 *                a reload does not prompt again
 *   LITE-ID-10, 13, 15 – a fresh browser starts the sign-in from the header's Login dialog: its lite link
 *                opens the sign-in dialog with the name focused; a browser already holding a lite
 *                identity is offered it too; a gateway not relaying update_authority leaves the
 *                Login dialog unchanged (a node without lite support: liteLoginEntry.spec.ts)
 *   LITE-ID-24 – an account whose root records a signer this site does not configure: the dialog
 *                does not name it as the passkey's keeper, says it is not offered here, and signs in
 *                through the configured signer, which the stored identity records
 *
 * The other LITE-ID specs are in liteIdentityPasskey.spec.ts.
 */

test.use({ fixtureTestName: 'litePost' });

const LITE_NAME = 'lite-smoke-1016';
const POST_URL = '/lite-test/@test-gateway-1/re-lite-test-478380rd5v/';
const HEALTH = {
  status: 'ok',
  hived: { ok: true, head_block_age_s: 1, stale: false },
  pools: { default: { reply: { ready: true, available_in_s: 0 } } }
};

/** A secured account with one other device, whose key never expires. */
const securedAuthority = (): Authority => ({
  owner: [keyMember(ROOT_KEY, { meta: { kind: 'passkey', signer: SIGNER, label: 'YubiKey 5 Series' } })],
  posting: [
    keyMember(OTHER_DEVICE_KEY, {
      meta: { kind: 'device', label: 'Firefox · Android', signer: SIGNER }
    })
  ]
});

/** Signs in to `LITE_NAME` from the open lite sign-in dialog, ending with the dialog closed. */
async function completeLiteSignIn(page: Page) {
  const dialog = page.getByTestId('lite-sign-in-dialog');
  await dialog.getByTestId('lite-sign-in-name').fill(LITE_NAME);
  await dialog.getByTestId('lite-sign-in-continue').click();
  await expect(dialog.getByTestId('lite-sign-in-signer')).toContainText('signer.syncad.com');
  await expect(dialog.getByText("This browser's key", { exact: true })).toBeVisible();
  await expect(dialog.getByTestId('lite-secure-passkey-label')).toHaveCount(0);
  await dialog.getByTestId('lite-sign-in-label').fill('Test browser');
  // The sign-in keeps the account's other device: it is listed before the passkey signs.
  await expect(dialog.getByTestId('lite-device-confirm-row')).toHaveAttribute('data-key', OTHER_DEVICE_KEY);
  await expect(dialog.getByTestId('lite-device-confirm-key')).toHaveText(OTHER_DEVICE_KEY);
  await expect(dialog.getByTestId('lite-device-confirm-never-expires')).toHaveText('Never expires');
  await dialog.getByTestId('lite-sign-in-confirm').click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

test.describe('Lite account sign-in on another device (fixture-based, mocked gateway and signer)', () => {
  test('LITE-ID-03: a fresh browser signs in with the passkey and posts as the account', async ({
    page,
    context
  }) => {
    const opened = await stubSigners(context);
    const gateway = await mockPasskeyGateway(page, LITE_NAME, securedAuthority());
    await page.route('**/api/lite-reply/health', (route) => route.fulfill({ json: HEALTH }));
    const replies: Record<string, unknown>[] = [];
    await page.route('**/api/lite-reply', (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      const body = route.request().postDataJSON() as {
        attester: string;
        attest_tx: { operations: { args: { permlink: string } }[] };
      };
      replies.push(body);
      return route.fulfill({
        json: {
          ok: true,
          trx_id: '0'.repeat(40),
          l1_author: 'test-gateway-2',
          permlink: body.attest_tx.operations[0].args.permlink
        }
      });
    });
    await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });

    const reply = page.getByTestId('comment-reply').first();
    await expect(reply).not.toHaveAttribute('aria-haspopup', 'dialog');
    const editor = page.getByTestId('lite-reply-editor');
    await openReplyEditor(reply, editor);
    await editor.locator('.cm-content').fill('Reply from a second device');
    await page.getByTestId('lite-reply-post').click();
    await page.getByTestId('lite-name-dialog').getByTestId('lite-name-sign-in-device').click();

    const owner = structuredClone(gateway.authority.owner);
    await completeLiteSignIn(page);
    await expect(page.getByText(`Signed with ${YUBIKEY.description}`, { exact: true })).toBeVisible();

    expect(opened).toEqual([SIGNER]);
    expect(gateway.relayed.map((tx) => tx.operations.map((op) => op.args.role))).toEqual([['posting']]);
    expect(gateway.authority.owner).toEqual(owner);
    const stored = await storedIdentity(page);
    expect(stored).toMatchObject({
      name: LITE_NAME,
      secured: true,
      registered: true,
      signer: SIGNER,
      ownerPublicKey: ROOT_KEY
    });
    expect(stored).not.toHaveProperty('ownerWif');
    const added = gateway.authority.posting.find((member) => member.value === stored?.postingPublicKey);
    expect(added?.meta).toEqual({ kind: 'device', label: 'Test browser', signer: SIGNER });
    expect(Date.parse(`${added?.expires}Z`) - Date.now()).toBeGreaterThan(89 * 86_400_000);
    await expect(page.getByTestId('lite-identity-name')).toHaveText(LITE_NAME);

    // The reply goes out as the account, with no registration: the account is on chain.
    await page.getByTestId('lite-reply-post').click();
    await expect.poll(() => replies.length).toBe(1);
    expect(replies[0]).toMatchObject({ attester: LITE_NAME });
    expect(replies[0]).not.toHaveProperty('register_tx');
  });

  test('LITE-ID-09: the first reply prompts to secure the account, once', async ({ page }) => {
    await mockPasskeyGateway(page, LITE_NAME, securedAuthority());
    await page.route('**/api/lite-reply/health', (route) => route.fulfill({ json: HEALTH }));
    await page.route('**/api/lite-gateway/names/*/availability', (route) => {
      const name = decodeURIComponent(route.request().url().split('/names/')[1].split('/')[0]);
      return route.fulfill({
        json: {
          name,
          available: true,
          lite_grammar_ok: true,
          l1_grammar_ok: true,
          lite_taken: false,
          l1_taken: false
        }
      });
    });
    await page.route('**/api/lite-reply', (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      const body = route.request().postDataJSON() as {
        attest_tx: { operations: { args: { permlink: string } }[] };
      };
      return route.fulfill({
        json: {
          ok: true,
          trx_id: '0'.repeat(40),
          l1_author: 'test-gateway-2',
          permlink: body.attest_tx.operations[0].args.permlink
        }
      });
    });
    await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });

    const reply = page.getByTestId('comment-reply').first();
    await expect(reply).not.toHaveAttribute('aria-haspopup', 'dialog');
    const editor = page.getByTestId('lite-reply-editor');
    await openReplyEditor(reply, editor);
    await editor.locator('.cm-content').fill('First guest reply');
    await page.getByTestId('lite-reply-post').click();
    await expect(page.getByTestId('lite-name-status')).toHaveAttribute('data-state', 'available');
    await page.getByTestId('lite-name-confirm').click();

    const prompt = page.getByTestId('lite-secure-prompt');
    await expect(prompt).toContainText('This account lives only in this browser.');
    await prompt.getByTestId('lite-secure-prompt-action').click();
    await expect(page.getByTestId('lite-secure-dialog')).toBeVisible();
    await expect(prompt).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('lite-identity-button')).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(prompt).toHaveCount(0);
  });
  test('LITE-ID-10: the Login dialog leads a fresh browser to the lite sign-in', async ({ page, context }) => {
    const opened = await stubSigners(context);
    await mockPasskeyGateway(page, LITE_NAME, securedAuthority());
    await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });

    const login = await openLoginDialog(page);
    await login.getByTestId('login-lite-passkey').click();
    await expect(login).toHaveCount(0);
    const dialog = page.getByTestId('lite-sign-in-dialog');
    await expect(dialog.getByTestId('lite-sign-in-name')).toBeFocused();

    await completeLiteSignIn(page);
    expect(opened).toEqual([SIGNER]);
    expect(await storedIdentity(page)).toMatchObject({ name: LITE_NAME, secured: true, signer: SIGNER });
    await expect(page.getByTestId('lite-identity-name')).toHaveText(LITE_NAME);
  });

  test('LITE-ID-15: a browser holding a lite identity is offered the lite sign-in from Login', async ({
    page,
    context
  }) => {
    await stubSigners(context);
    await mockPasskeyGateway(page, LITE_NAME, securedAuthority());
    await holdIdentity(page, unsecuredIdentity('lite-other-1'));
    await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('lite-identity-name')).toHaveText('lite-other-1');
    await page.getByTestId('lite-identity-button').click();
    await page.getByTestId('lite-identity-menu').getByTestId('lite-identity-sign-in').click();
    const login = page.getByTestId('login-dialog');
    await login.getByTestId('login-lite-passkey').click();

    await completeLiteSignIn(page);
    expect(await storedIdentity(page)).toMatchObject({ name: LITE_NAME, secured: true });
    await expect(page.getByTestId('lite-identity-name')).toHaveText(LITE_NAME);
  });

  test('LITE-ID-24: a root naming a signer not configured here signs in through the configured one', async ({
    page,
    context
  }) => {
    const opened = await stubSigners(context);
    const foreign = await watchForeignSigner(context);
    const authority = securedAuthority();
    authority.owner[0].meta = { kind: 'passkey', signer: FOREIGN_SIGNER, label: 'YubiKey 5 Series' };
    await mockPasskeyGateway(page, LITE_NAME, authority);
    await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });

    const login = await openLoginDialog(page);
    await login.getByTestId('login-lite-passkey').click();
    const dialog = page.getByTestId('lite-sign-in-dialog');
    await dialog.getByTestId('lite-sign-in-name').fill(LITE_NAME);
    await dialog.getByTestId('lite-sign-in-continue').click();
    await expect(dialog.getByTestId('lite-signer-not-configured')).toContainText('evil.example');
    await expect(dialog.getByTestId('lite-sign-in-signer')).toHaveCount(0);
    await expect(dialog).not.toContainText('kept by evil.example');
    await dialog.getByTestId('lite-sign-in-confirm').click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });

    expect(opened).toEqual([SIGNER]);
    expect(await storedIdentity(page)).toMatchObject({ name: LITE_NAME, secured: true, signer: SIGNER });
    expect(foreign).toEqual([]);
  });

  test('LITE-ID-13: without update_authority relay the Login dialog has no lite link', async ({ page }) => {
    await mockPasskeyGateway(page, LITE_NAME, securedAuthority(), false);
    const info = page.waitForResponse((response) => response.url().endsWith('/api/lite-reply'));
    await page.goto(POST_URL, { waitUntil: 'domcontentloaded' });

    const login = await openLoginDialog(page);
    await info;
    await page.waitForTimeout(1000);
    await expect(login.getByTestId('login-lite-passkey')).toHaveCount(0);
  });
});
