import type { Server } from 'node:http';
import { test, expect, type Page } from '@playwright/test';
import { FIXTURE_ACCOUNT_RECOVERY_URL } from '../support/accountRecovery';
import { WALLET_BASE_PATH } from '../support/basePath';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub } from '../support/walletApiStub';

/**
 * Account recovery is the external tool's the deployment configures (REACT_APP_ACCOUNT_RECOVERY_URL,
 * FIXTURE_ACCOUNT_RECOVERY_URL in the fixture server's environment): the recovery paths answer a
 * temporary redirect to exactly its address, and the password page's "Recover Account" link opens
 * it in a new tab, or is not there without a valid setting (put in the `__ENV.js` the browser reads
 * it from). The API answers come from the stub node (support/walletApiStub.ts).
 */

const TEMPORARY = 307;
const EVIL_HOST = 'evil.example';
const RECOVERY_PATHS = ['/recovery_step_1', '/recover_account_step_1', '/recover_account_step_2'];

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub();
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

/** The absolute URL of a wallet path under its base path. */
function walletUrl(baseURL: string | undefined, path: string): string {
  return `${new URL(baseURL ?? '').origin}${WALLET_BASE_PATH}${path}`;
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

test('WALLET-RECOVERY-01 — the recovery paths answer a temporary redirect to exactly the tool', async ({
  request,
  baseURL
}) => {
  const hostHeaders: Record<string, string>[] = [{}, { host: EVIL_HOST }, { 'x-forwarded-host': EVIL_HOST }];
  for (const path of RECOVERY_PATHS) {
    for (const url of [walletUrl(baseURL, path), walletUrl(baseURL, `${path}?x=1`)]) {
      for (const headers of hostHeaders) {
        for (const method of ['get', 'head'] as const) {
          const response = await request[method](url, { maxRedirects: 0, headers });
          const what = `${method.toUpperCase()} ${url} ${JSON.stringify(headers)}`;
          expect(response.status(), what).toBe(TEMPORARY);
          expect(response.headers()['location'], what).toBe(FIXTURE_ACCOUNT_RECOVERY_URL);
        }
      }
    }
  }
});

test('WALLET-RECOVERY-02 — the password page links the recovery tool in a new tab', async ({ page }) => {
  await logInAsStubAccount(page);
  await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);

  const link = page.getByRole('link', { name: 'Recover Account' });
  await expect(link).toHaveAttribute('href', FIXTURE_ACCOUNT_RECOVERY_URL);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});

for (const value of [undefined, '', 'http://recovery.example/', '/recovery']) {
  test(`WALLET-RECOVERY-03 — the setting ${JSON.stringify(value)} gives the password page no recovery link`, async ({
    page
  }) => {
    await configureRecoveryUrl(page, value);
    await logInAsStubAccount(page);
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/password`);

    await expect(page.getByLabel('Current master password or owner key')).toBeVisible();
    await expect(page.getByText('Recover Account')).toHaveCount(0);
    await expect(page.locator('a[href*="recover"]')).toHaveCount(0);
  });
}
