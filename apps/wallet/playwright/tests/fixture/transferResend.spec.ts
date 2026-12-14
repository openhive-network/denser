import type { Server } from 'node:http';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { installBroadcastInterceptor } from '../support/broadcastInterceptor';
import { BALANCE_REJECTION, type BroadcastRefusal, jsonRpcError, refuseBroadcasts } from '../support/balanceRejection';
import {
  type TransferDialogTexts,
  confirmDialog,
  fillTransfer,
  openTransferDialog,
  transferDialogTexts
} from '../support/transferDialog';
import { logInAsStubAccount, startWalletApiStub, storeStubAccountKey } from '../support/walletApiStub';
import enSmartSigner from '../../../../../packages/smart-signer/locales/en/smart-signer.json';
import plSmartSigner from '../../../../../packages/smart-signer/locales/pl/smart-signer.json';
import enWallet from '../../../locales/en/common_wallet.json';
import plWallet from '../../../locales/pl/common_wallet.json';

/**
 * A transfer whose broadcast the node answers with an error may still apply: the node may have taken it.
 * The wallet records it before the broadcast goes out; Next and OK again send that same signed transaction,
 * signing nothing; after a reload, the same transfer waits for the wallet's server to tell, from the stub
 * node's `transaction_status_api.find_transaction`, whether the first one applied. The key that signs is
 * checked against the account's keys, which the stub account leaves to the broadcast, and is sent to no node.
 */

/** Randomly generated, of no account. */
const ACTIVE_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';
const MEMO = 'resend me';

/** What the stub node answers about a transaction, as the wallet's server asks it */
const chain = { status: 'unknown' };

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub(undefined, {
    'transaction_status_api.find_transaction': () => ({ status: chain.status })
  });
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

test.beforeEach(async ({ context }) => {
  chain.status = 'unknown';
  // As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => true });
  });
});

const GATEWAY_502: BroadcastRefusal = (route) =>
  route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' });

const REFUSALS: Record<string, BroadcastRefusal> = {
  'a JSON-RPC error answer': BALANCE_REJECTION,
  'an HTTP 502 from a gateway': GATEWAY_502,
  'an error naming transaction_expiration_exception': jsonRpcError({
    code: -32003,
    message: 'transaction_expiration_exception: now < trx.expiration',
    data: { code: 3020000, name: 'transaction_expiration_exception', message: 'transaction expiration exception' }
  })
};

/** A node error no message of the app names: unlike a well-known refusal, its toast stays until closed */
const UNKNOWN_REJECTION = jsonRpcError({
  code: -32003,
  message: 'Assert Exception:false: an assertion no known reason matches',
  data: { code: 10, name: 'assert_exception', message: 'Assert Exception' }
});

/** The JSON-RPC methods the page sends, as they go out */
const recordMethods = (page: Page): string[] => {
  const methods: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    try {
      const { method } = JSON.parse(request.postData() ?? '');
      if (typeof method === 'string') methods.push(method);
    } catch {
      // not JSON-RPC
    }
  });
  return methods;
};

const EN_TEXTS = transferDialogTexts(enWallet);

const openSignedIn = async (page: Page, texts = EN_TEXTS): Promise<Locator> => {
  await logInAsStubAccount(page, 'active');
  await storeStubAccountKey(page, 'active', ACTIVE_WIF);
  return openTransferDialog(page, texts);
};

/** Next, then OK on the confirmation it opens */
const confirmTransfer = async (page: Page, dialog: Locator, texts: TransferDialogTexts = EN_TEXTS) => {
  await dialog.getByRole('button', { name: texts.next }).click();
  await confirmDialog(page, texts).getByRole('button', { name: texts.ok }).click();
  await expect(confirmDialog(page, texts)).toBeHidden({ timeout: 20_000 });
};

/** Longer than the 5 s after which Radix closes a toast with no `duration` of its own */
const PAST_DEFAULT_TOAST_DURATION_MS = 6_000;

/**
 * Waits past the default toast duration with the pointer off the toast (hovering it pauses Radix's timer)
 * and checks `message` is still shown
 */
const expectToStayOpen = async (page: Page, message: Locator) => {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(PAST_DEFAULT_TOAST_DURATION_MS);
  await expect(message).toBeVisible();
};

/** Triple-clicks the transaction id in `message`, with the transfer dialog still open, and checks it is selected */
const expectIdSelectable = async (page: Page, message: Locator) => {
  const id = message.getByTestId('transaction-not-confirmed-id');
  const transactionId = await id.textContent();
  expect(transactionId).toMatch(/^[0-9a-f]{40}$/);
  await id.click({ clickCount: 3 });
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe(transactionId);
};

/** Presses Tab until `target` has focus, at most `MAX_TABS` times */
const MAX_TABS = 40;
const tabTo = async (page: Page, target: Locator) => {
  for (let presses = 0; presses < MAX_TABS; presses++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`Tab did not reach ${target} in ${MAX_TABS} presses`);
};

/** Sends a transfer the node answers with an error no message names; returns the dialog, still open, and the id */
const failTransferWithUnknownRejection = async (page: Page) => {
  await installBroadcastInterceptor(page);
  const refused = await refuseBroadcasts(page, UNKNOWN_REJECTION);
  const dialog = await openSignedIn(page);
  await fillTransfer(dialog, MEMO);
  await confirmTransfer(page, dialog);
  await refused.waitForCount(1);
  const transactionId = await page
    .getByTestId('broadcast-failed-message')
    .getByTestId('transaction-not-confirmed-id')
    .textContent();
  expect(transactionId).toMatch(/^[0-9a-f]{40}$/);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('transfer-dialog-transaction-id')).toHaveText(transactionId ?? '');
  return { dialog, transactionId };
};

type Box = { x: number; y: number; width: number; height: number };

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const FAILURE_TOAST = 'li[data-state=open]:has([data-testid=broadcast-failed-message])';

/** How long after the failure toast first shows to keep sampling it: past its entrance animation */
const ENTRANCE_SAMPLE_MS = 1_000;

/**
 * Records the failure toast's box on every frame from when it first shows until `ENTRANCE_SAMPLE_MS` later,
 * so a toast that sweeps over a button while it slides in is caught too
 */
const sampleFailureToastBoxes = (page: Page) =>
  page.evaluate(
    ([selector, sampleMs]) =>
      new Promise<Box[]>((resolve) => {
        const boxes: Box[] = [];
        let firstSeen: number | undefined;
        const sample = (now: number) => {
          const toast = document.querySelector(selector);
          if (toast) {
            const { x, y, width, height } = toast.getBoundingClientRect();
            boxes.push({ x, y, width, height });
            firstSeen ??= now;
          }
          if (firstSeen !== undefined && now - firstSeen > sampleMs) resolve(boxes);
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }),
    [FAILURE_TOAST, ENTRANCE_SAMPLE_MS] as const
  );

/** Checks `button` is what a pointer at its centre hits, and that none of `toastBoxes` overlaps it */
const expectClearOfToast = async (button: Locator, toastBoxes: Box[]) => {
  await expect(button).toBeVisible();
  const hitAtCentre = await button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  expect(hitAtCentre).toBe(true);
  const buttonBox = await button.boundingBox();
  if (!buttonBox) throw new Error('the button has no box');
  const covering = toastBoxes.filter((toastBox) => overlap(toastBox, buttonBox));
  expect(covering, `toast boxes over button ${JSON.stringify(buttonBox)}`).toEqual([]);
};

/** Desktop widths at which a right-anchored toast and the centred dialog share columns */
const NARROW_DESKTOP_VIEWPORTS = [
  { width: 1024, height: 768 },
  { width: 800, height: 600 }
];

/** Phone portrait sizes, below sm, at which the toast and the confirm dialog are both anchored at the top */
const PHONE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 800 }
];

/** A phone held sideways: wider than sm, so dialogs are centred, but lower than a grown dialog */
const PHONE_LANDSCAPE = { width: 844, height: 390 };

const expectWithinViewport = async (element: Locator, viewport: { width: number; height: number }) => {
  const box = await element.boundingBox();
  if (!box) throw new Error(`${element} has no box`);
  expect(box.y, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, JSON.stringify(box)).toBeLessThanOrEqual(viewport.height);
};

/** Checks `button` is what a pointer at its centre hits, scrolled to as a pointer user would */
const expectHitAtCentre = async (button: Locator) => {
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeInViewport({ ratio: 1 });
  const hitAtCentre = await button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  expect(hitAtCentre).toBe(true);
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `request_error.pending_until` of `signer`, with any time that has a digit in it */
const pendingUntil = (signer: { request_error: { pending_until: string } }) =>
  new RegExp(signer.request_error.pending_until.split('{{time}}').map(escapeRegExp).join('\\d[^.]*'));

const LOCALES = {
  en: { wallet: enWallet, signer: enSmartSigner },
  pl: { wallet: plWallet, signer: plSmartSigner }
};

/** A message on the page that says nothing was sent */
const nothingSent = (page: Page) => page.getByText(/nothing was sent|Not sent/i);

test.describe('Wallet transfer whose broadcast failed', () => {
  for (const [kind, refusal] of Object.entries(REFUSALS)) {
    test(`WALLET-TX-RESEND-01 — after ${kind}, Next and OK send the same transaction again`, async ({ page }) => {
      await installBroadcastInterceptor(page);
      const refused = await refuseBroadcasts(page, refusal);
      const methods = recordMethods(page);
      const dialog = await openSignedIn(page);
      await fillTransfer(dialog, MEMO);

      await confirmTransfer(page, dialog);
      await refused.waitForCount(1);
      await expect(page.getByTestId('broadcast-failed-message').or(page.getByTestId('transaction-not-confirmed-message')).first()).toBeVisible();
      await expect(nothingSent(page)).toHaveCount(0);

      if (await dialog.isHidden()) {
        // A request that got no answer closes the dialog, as one the node took: open it again
        await fillTransfer(await openTransferDialog(page), MEMO);
      }
      await confirmTransfer(page, page.getByRole('dialog', { name: 'Transfer To Account', exact: true }));
      await refused.waitForCount(2);

      expect(refused.calls[1].params).toEqual(refused.calls[0].params);
      expect(methods.filter((method) => method.endsWith('.verify_authority'))).toEqual([]);
      await expect(nothingSent(page)).toHaveCount(0);
    });
  }

  for (const viewport of NARROW_DESKTOP_VIEWPORTS) {
    test(`WALLET-TX-RESEND-07 — at ${viewport.width}x${viewport.height}, a toast that stays open leaves Next and OK clickable`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      await installBroadcastInterceptor(page);
      const refused = await refuseBroadcasts(page, GATEWAY_502);
      const dialog = await openSignedIn(page);
      await fillTransfer(dialog, MEMO);
      const enteringToastBoxes = sampleFailureToastBoxes(page);
      await confirmTransfer(page, dialog);
      await refused.waitForCount(1);
      const toastBoxes = await enteringToastBoxes;
      expect(toastBoxes.length).toBeGreaterThan(0);
      await expect(dialog).toBeVisible();

      const next = dialog.getByRole('button', { name: EN_TEXTS.next });
      await expectClearOfToast(next, toastBoxes);
      await next.click();
      const ok = confirmDialog(page, EN_TEXTS).getByRole('button', { name: EN_TEXTS.ok });
      await expectClearOfToast(ok, toastBoxes.slice(-1));
      await ok.click();
      await refused.waitForCount(2);

      expect(refused.calls[1].params).toEqual(refused.calls[0].params);
    });
  }

  for (const viewport of PHONE_VIEWPORTS) {
    for (const [locale, { wallet }] of Object.entries(LOCALES)) {
      test(`WALLET-TX-RESEND-08 — at ${viewport.width}x${viewport.height} (${locale}), a toast that stays open keeps clear of the confirm dialog`, async ({
        page,
        baseURL
      }) => {
        await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL }]);
        const texts = transferDialogTexts(wallet);
        await page.setViewportSize(viewport);
        await installBroadcastInterceptor(page);
        const refused = await refuseBroadcasts(page, GATEWAY_502);
        const dialog = await openSignedIn(page, texts);
        await fillTransfer(dialog, MEMO, texts);
        const enteringToastBoxes = sampleFailureToastBoxes(page);
        await confirmTransfer(page, dialog, texts);
        await refused.waitForCount(1);
        const toastBoxes = await enteringToastBoxes;
        expect(toastBoxes.length).toBeGreaterThan(0);
        await expect(dialog).toBeVisible();

        const next = dialog.getByRole('button', { name: texts.next });
        await expectClearOfToast(next, toastBoxes);
        await next.click();
        const confirm = confirmDialog(page, texts);
        await expect(confirm).toBeVisible();
        const settled = toastBoxes.slice(-1);
        const confirmBox = await confirm.boundingBox();
        if (!confirmBox) throw new Error('the confirm dialog has no box');
        const covering = settled.filter((toastBox) => overlap(toastBox, confirmBox));
        expect(covering, `toast boxes over the confirm dialog ${JSON.stringify(confirmBox)}`).toEqual([]);
        for (const button of await confirm.getByRole('button').all()) await expectClearOfToast(button, settled);
        // Held to the strip below the dialog, the toast scrolls: its id is still within reach
        const toastId = page.locator(FAILURE_TOAST).getByTestId('transaction-not-confirmed-id');
        await toastId.scrollIntoViewIfNeeded();
        await expect(toastId).toBeInViewport();
        await confirm.getByRole('button', { name: texts.ok }).click();
        await refused.waitForCount(2);

        expect(refused.calls[1].params).toEqual(refused.calls[0].params);
      });
    }
  }

  for (const [locale, { wallet }] of Object.entries(LOCALES)) {
    test(`WALLET-TX-RESEND-09 — at ${PHONE_LANDSCAPE.width}x${PHONE_LANDSCAPE.height} (${locale}), the dialog grown by the failure fits the screen and Next and OK resend`, async ({
      page,
      baseURL
    }) => {
      await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL }]);
      const texts = transferDialogTexts(wallet);
      await page.setViewportSize(PHONE_LANDSCAPE);
      await installBroadcastInterceptor(page);
      const refused = await refuseBroadcasts(page, GATEWAY_502);
      const dialog = await openSignedIn(page, texts);
      await fillTransfer(dialog, MEMO, texts);
      await confirmTransfer(page, dialog, texts);
      await refused.waitForCount(1);
      await expect(dialog.getByTestId('transfer-dialog-transaction-id')).toBeVisible();

      await expectWithinViewport(dialog, PHONE_LANDSCAPE);
      const next = dialog.getByRole('button', { name: texts.next });
      await expectHitAtCentre(next);
      await next.click();
      const confirm = confirmDialog(page, texts);
      await expect(confirm).toBeVisible();
      await expectWithinViewport(confirm, PHONE_LANDSCAPE);
      const ok = confirm.getByRole('button', { name: texts.ok });
      await expectHitAtCentre(ok);
      await ok.click();
      await refused.waitForCount(2);

      expect(refused.calls[1].params).toEqual(refused.calls[0].params);
    });
  }

  test('WALLET-TX-RESEND-02 — after a reload, the same transfer waits for the server to tell how the first one settled; both toasts stay until closed', async ({
    page
  }) => {
    await installBroadcastInterceptor(page);
    const refused = await refuseBroadcasts(page, UNKNOWN_REJECTION);
    const dialog = await openSignedIn(page);
    await fillTransfer(dialog, MEMO);
    await confirmTransfer(page, dialog);
    await refused.waitForCount(1);
    const failed = page.getByTestId('broadcast-failed-message');
    await expect(failed).toBeVisible();
    await expectToStayOpen(page, failed);
    await expectIdSelectable(page, failed);

    // May still apply: held back, nothing signed or sent
    await page.reload();
    const reloaded = await openTransferDialog(page);
    await fillTransfer(reloaded, MEMO);
    await confirmTransfer(page, reloaded);
    const pending = enSmartSigner.request_error.earlier_may_still_apply.split('{{time}}')[0];
    const heldBack = page.getByTestId('transaction-not-confirmed-message').filter({ hasText: pending });
    await expect(heldBack).toBeVisible();
    expect(refused.calls).toHaveLength(1);
    await expectToStayOpen(page, heldBack);
    await expectIdSelectable(page, heldBack);

    // Applied: the user is told, nothing is sent
    chain.status = 'within_irreversible_block';
    await confirmTransfer(page, reloaded);
    await expect(
      page.getByTestId('transaction-not-confirmed-message').getByText(enSmartSigner.request_error.earlier_applied)
    ).toBeVisible();
    expect(refused.calls).toHaveLength(1);
  });

  test('WALLET-TX-RESEND-03 — after a reload, a transfer whose first one expired is signed anew', async ({ page }) => {
    await installBroadcastInterceptor(page);
    const refused = await refuseBroadcasts(page, BALANCE_REJECTION);
    const dialog = await openSignedIn(page);
    await fillTransfer(dialog, MEMO);
    await confirmTransfer(page, dialog);
    await refused.waitForCount(1);

    chain.status = 'expired_irreversible';
    await page.reload();
    const reloaded = await openTransferDialog(page);
    await fillTransfer(reloaded, MEMO);
    await confirmTransfer(page, reloaded);
    await refused.waitForCount(2);

    const signatures = (index: number) => (refused.calls[index].params as { trx: { signatures: string[] } }).trx.signatures;
    expect(signatures(1)).not.toEqual(signatures(0));
  });

  test('WALLET-TX-RESEND-04 — with the dialog still open, the keyboard reaches a copy button in it that copies the id and says so', async ({
    page,
    context
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { dialog, transactionId } = await failTransferWithUnknownRejection(page);

    await tabTo(page, dialog.getByRole('button', { name: enSmartSigner.request_error.copy_transaction_id }));
    await page.keyboard.press('Enter');

    await expect(dialog.getByTestId('transfer-dialog-transaction-id-copy-status')).toHaveText(
      enSmartSigner.request_error.transaction_id_copied
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(transactionId);
  });

  test('WALLET-TX-RESEND-05 — without navigator.clipboard, copying throws nothing and selects the id', async ({
    page,
    context
  }) => {
    // As in an insecure context (plain http)
    await context.addInitScript(() => {
      Reflect.deleteProperty(Navigator.prototype, 'clipboard');
    });
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    const { dialog, transactionId } = await failTransferWithUnknownRejection(page);
    expect(await page.evaluate(() => 'clipboard' in navigator)).toBe(false);

    await dialog.getByRole('button', { name: enSmartSigner.request_error.copy_transaction_id }).click();

    await expect(dialog.getByTestId('transfer-dialog-transaction-id-copy-status')).not.toBeEmpty();
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe(transactionId);
    expect(pageErrors).toEqual([]);
  });

  for (const [locale, { wallet, signer }] of Object.entries(LOCALES)) {
    test(`WALLET-TX-RESEND-06 — in ${locale}, with the dialog still open, screen readers get the reason, that it may still apply until when, and the id`, async ({
      page,
      baseURL
    }) => {
      await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL }]);
      const texts = transferDialogTexts(wallet);
      await installBroadcastInterceptor(page);
      const refused = await refuseBroadcasts(page, UNKNOWN_REJECTION);
      const dialog = await openSignedIn(page, texts);
      await fillTransfer(dialog, MEMO, texts);
      await confirmTransfer(page, dialog, texts);
      await refused.waitForCount(1);
      await expect(dialog).toBeVisible();
      const transactionId = await dialog.getByTestId('transfer-dialog-transaction-id').textContent();
      expect(transactionId).toMatch(/^[0-9a-f]{40}$/);

      // The modal dialog hides the rest of the page, the toast with it, from the accessibility tree
      const tree = await page.locator('body').ariaSnapshot();
      expect(tree).toContain(signer.broadcast_error.node_refused_unknown);
      expect(tree).toContain(signer.request_error.broadcast_failed);
      expect(tree).toMatch(pendingUntil(signer));
      expect(tree).toContain(transactionId);
      await expect(dialog.getByRole('status').filter({ hasText: signer.request_error.broadcast_failed })).toHaveAttribute(
        'aria-live',
        'polite'
      );
    });
  }
});
