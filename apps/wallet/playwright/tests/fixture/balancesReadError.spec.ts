import type { Server } from 'node:http';
import { test, expect, type Page, type Route } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { FIXTURE_API_PORT } from '../support/apiStub';
import { STUB_ACCOUNT, startWalletApiStub } from '../support/walletApiStub';

/**
 * A failed browser read of the dynamic global properties, the balances of /@account/transfers need,
 * leaves the page's error with Retry instead of the loading spinner, whether the request fails or its
 * answer fails the read client's shape check; Retry loads the balances once the read answers.
 * The other reads come from the stub node (support/walletApiStub.ts).
 */

const DYNAMIC_GLOBAL_PROPERTIES = 'database_api.get_dynamic_global_properties';
/** No retries pile up before the error: it shows within a few seconds. */
const ERROR_TIMEOUT = 10_000;

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub();
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

test.use({ locale: 'en-US' });

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

/** Fails the browser's dynamic global properties reads through `fail` while `failing()` holds. */
const failDynamicGlobalProperties = async (
  page: Page,
  failing: () => boolean,
  fail: (route: Route, id: unknown) => Promise<void>
) => {
  await page.route(
    (url) => url.port === String(FIXTURE_API_PORT),
    async (route) => {
      const request = route.request();
      const body = request.method() === 'POST' ? request.postDataJSON() : undefined;
      if (body?.method !== DYNAMIC_GLOBAL_PROPERTIES || !failing()) return route.fallback();
      await fail(route, body.id);
    }
  );
};

const FAILURES: { name: string; fail: (route: Route, id: unknown) => Promise<void> }[] = [
  { name: 'a network failure', fail: (route) => route.abort('connectionreset') },
  {
    name: 'an answer that fails the shape check',
    fail: (route, id) =>
      route.fulfill({
        json: { jsonrpc: '2.0', id, result: { head_block_number: 'not a number' } },
        headers: { 'access-control-allow-origin': '*' }
      })
  }
];

test.describe('Wallet balances read error', () => {
  for (const [index, { name, fail }] of FAILURES.entries()) {
    test(`WALLET-BALANCES-ERROR-0${index + 1} — ${name} shows the error with Retry, and Retry loads the balances`, async ({
      page
    }) => {
      let failing = true;
      await failDynamicGlobalProperties(page, () => failing, fail);

      await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);

      await expect(page.getByTestId('wallet-balances-error')).toContainText('Could not load the wallet balances.', {
        timeout: ERROR_TIMEOUT
      });
      await expect(page.getByTestId('wallet-hive-value')).toHaveCount(0);

      failing = false;
      await page.getByTestId('wallet-balances-retry').click();

      await expect(page.getByTestId('wallet-hive-value')).toContainText('1,234.567 HIVE');
      await expect(page.getByTestId('wallet-balances-error')).toHaveCount(0);
    });
  }
});
