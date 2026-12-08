import type { Server } from 'node:http';
import { test, expect } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { logInAsStubAccount, startWalletApiStub } from '../support/walletApiStub';
import { recordWasmRequests } from '../support/wasmRequests';

/**
 * A reader logged in with safe storage never waits for wax's wasm on a read-only page: the header
 * leaves the key types safe storage holds unread, as reading them starts hb-auth's online client
 * and wax, until the account menu opens or the page signs. The API answers come from the stub node
 * (support/walletApiStub.ts).
 */

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub();
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

test('WALLET-SAFE-STORAGE-WASM-01 — a safe-storage session on /market requests no .wasm', async ({ page }) => {
  await logInAsStubAccount(page, { loginType: 'hbauth', keyType: 'posting' });
  const wasmRequests = recordWasmRequests(page);

  await page.goto(`${WALLET_BASE_PATH}/market`);
  await expect(page.getByTestId('profile-avatar-button')).toBeVisible();
  await expect(page.getByTestId('market-last-price-value')).toContainText('0.250000');
  await page.waitForLoadState('networkidle');

  expect(wasmRequests).toEqual([]);
});
