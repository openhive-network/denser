import type { Server } from 'node:http';
import { test, expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { FIXTURE_BLOG_URL, WALLET_BASE_PATH } from '../support/basePath';
import { STUB_ACCOUNT, startWalletApiStub } from '../support/walletApiStub';

/**
 * condenser wallet URLs denser serves elsewhere answer a permanent redirect there (#2027):
 * `/@user/settings` and the FAQ, terms and privacy pages to the blog's (REACT_APP_BLOG_DOMAIN), and
 * a mixed-case account to the lower-cased one. No Location leaves the site or the blog's configured
 * address. The API answers of the page a redirect ends on come from the stub node
 * (support/walletApiStub.ts).
 */

const PERMANENT = 308;
const EVIL_HOST = 'evil.example';
const UPPER_ACCOUNT = STUB_ACCOUNT.toUpperCase();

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

/** The absolute URL of a wallet path under its base path, sent as it is written. */
function walletUrl(baseURL: string | undefined, path: string): string {
  return `${new URL(baseURL ?? '').origin}${WALLET_BASE_PATH}${path}`;
}

async function getUnfollowed(
  request: APIRequestContext,
  url: string,
  headers?: Record<string, string>
): Promise<APIResponse> {
  return request.get(url, { maxRedirects: 0, headers });
}

/** The Location of a response, resolved against the URL it answers, or null without one. */
function locationOf(response: APIResponse): URL | null {
  const location = response.headers()['location'];
  return location ? new URL(location, response.url()) : null;
}

test('WALLET-LEGACY-URL-01 — blog pages answer a permanent redirect to the blog', async ({ request, baseURL }) => {
  const redirects: [string, string][] = [
    [`/@${STUB_ACCOUNT}/settings`, `/@${STUB_ACCOUNT}/settings`],
    [`/@${UPPER_ACCOUNT}/settings`, `/@${STUB_ACCOUNT}/settings`],
    [`/%40${UPPER_ACCOUNT}/settings?tab=1`, `/@${STUB_ACCOUNT}/settings?tab=1`],
    ['/faq.html', '/faq.html'],
    ['/tos.html', '/tos.html'],
    ['/privacy.html', '/privacy.html']
  ];
  for (const [path, target] of redirects) {
    const response = await getUnfollowed(request, walletUrl(baseURL, path));
    expect(response.status(), path).toBe(PERMANENT);
    expect(locationOf(response)?.toString(), path).toBe(`${FIXTURE_BLOG_URL}${target}`);
  }
});

test('WALLET-LEGACY-URL-02 — a mixed-case account answers a permanent redirect to the lower-cased one', async ({
  request,
  baseURL
}) => {
  const redirects: [string, string][] = [
    [`/@${UPPER_ACCOUNT}`, `/@${STUB_ACCOUNT}`],
    [`/%40${UPPER_ACCOUNT}/transfers`, `/@${STUB_ACCOUNT}/transfers`],
    [`/@${UPPER_ACCOUNT}/delegations?x=1`, `/@${STUB_ACCOUNT}/delegations?x=1`]
  ];
  for (const [path, target] of redirects) {
    const response = await getUnfollowed(request, walletUrl(baseURL, path));
    expect(response.status(), path).toBe(PERMANENT);
    expect(locationOf(response)?.toString(), path).toBe(walletUrl(baseURL, target));
  }
});

test('WALLET-LEGACY-URL-03 — a mixed-case account page renders under the lower-cased URL', async ({
  page,
  baseURL
}) => {
  const response = await page.goto(walletUrl(baseURL, `/@${UPPER_ACCOUNT}/transfers`));

  expect(response?.status()).toBe(200);
  expect(page.url()).toBe(walletUrl(baseURL, `/@${STUB_ACCOUNT}/transfers`));
  await expect(page.getByTestId('profile-navigation')).toBeVisible();
});

test('WALLET-LEGACY-URL-04 — a URL the wallet serves is not redirected', async ({ request, baseURL }) => {
  const response = await getUnfollowed(request, walletUrl(baseURL, `/@${STUB_ACCOUNT}/transfers`));

  expect(response.status()).toBe(200);
  expect(locationOf(response)).toBeNull();
});

test('WALLET-LEGACY-URL-05 — no Location leaves the site or the blog, whatever the path or host headers', async ({
  request,
  baseURL
}) => {
  const allowed = [new URL(baseURL ?? '').origin, new URL(FIXTURE_BLOG_URL).origin];
  const paths = [
    '//evil.example/@User',
    '/\\evil.example/@User',
    '/%2F%2Fevil.example/@User',
    '/%5Cevil.example/@User',
    `/@${UPPER_ACCOUNT}`,
    `/@${UPPER_ACCOUNT}/settings`,
    '/faq.html'
  ];
  const hostHeaders: Record<string, string>[] = [{}, { host: EVIL_HOST }, { 'x-forwarded-host': EVIL_HOST }];
  for (const headers of hostHeaders) {
    for (const path of paths) {
      const location = locationOf(await getUnfollowed(request, walletUrl(baseURL, path), headers));
      expect(allowed, `${path} ${JSON.stringify(headers)}`).toContain(location?.origin ?? allowed[0]);
    }
  }
});
