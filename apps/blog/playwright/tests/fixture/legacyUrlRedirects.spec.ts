import type { APIRequestContext, APIResponse } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';

/**
 * condenser URLs the blog serves at another path answer a permanent redirect there (#2027): the
 * condenser profile `/@user/blog`, account and tag segments in mixed case, `/recent`, `/login.html`
 * and `/~witnesses` (the wallet's page). Every Location is on the site's own origin (or the wallet's
 * configured address), never on a host the request names. The redirects are the proxy's, made before
 * any API call; the post the post rows end on is the `postDetail` recording's.
 *
 * Tagged @basepath: .aidev/run-fixture-e2e.sh runs it again under FIXTURE_BASE_PATH.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- legacyUrlRedirects
 */

test.use({ fixtureTestName: 'postDetail' });

const BASE_PATH = process.env.FIXTURE_BASE_PATH ?? '';
const COMMUNITY = 'hive-160391';
const AUTHOR = 'gtg';
const PERMLINK = 'hive-hardfork-25-jump-starter-kit';
const POST_PATH = `/${COMMUNITY}/@${AUTHOR}/${PERMLINK}`;
const PERMANENT = 308;
const EVIL_HOST = 'evil.example';

/** The absolute URL of a site path under the base path, sent as it is written. */
function siteUrl(baseURL: string | undefined, path: string): string {
  return `${new URL(baseURL ?? '').origin}${BASE_PATH}${path}`;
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

/** The wallet endpoint the server was started with: react-env writes it to __ENV.js. */
async function walletEndpoint(request: APIRequestContext, baseURL: string | undefined): Promise<string | undefined> {
  const script = await (await request.get(siteUrl(baseURL, '/__ENV.js'))).text();
  const env: Record<string, string> = JSON.parse(script.slice(script.indexOf('{'), script.lastIndexOf('}') + 1));
  return env.REACT_APP_WALLET_ENDPOINT || undefined;
}

const REDIRECTS: [string, string][] = [
  ['/@gtg/blog', '/@gtg'],
  ['/%40gtg/blog', '/@gtg'],
  ['/@GTG/blog', '/@gtg'],
  ['/@Gtg', '/@gtg'],
  ['/%40GTG/posts', '/@gtg/posts'],
  [`/@GTG/${PERMLINK}`, `/@gtg/${PERMLINK}`],
  [`/Hive-160391/@GTG/${PERMLINK}`, POST_PATH],
  [`/${COMMUNITY}/@Gtg/${PERMLINK}`, POST_PATH],
  ['/trending/Hive', '/trending/hive'],
  ['/hot/Hive-160391', '/hot/hive-160391'],
  ['/created/Photography', '/created/photography'],
  ['/payout/Hive', '/payout/hive'],
  ['/muted/Hive', '/muted/hive'],
  ['/recent', '/created'],
  ['/recent/Hive', '/created/hive'],
  ['/login.html', '/login'],
  ['/@Gtg?sort=new', '/@gtg?sort=new']
];

const UNSAFE_PATHS = [
  '//evil.example/@User',
  '/\\evil.example/@User',
  '/%2F%2Fevil.example/@User',
  '/%5Cevil.example/@User',
  '//evil.example/@User/post',
  '/%2F%2Fevil.example/@User/post'
];

test.describe('Legacy condenser URL redirects', { tag: '@basepath' }, () => {
  test('LEGACY-URL-01 — each condenser URL answers a permanent redirect on the site', async ({ request, baseURL }) => {
    for (const [path, target] of REDIRECTS) {
      const response = await getUnfollowed(request, siteUrl(baseURL, path));
      expect(response.status(), path).toBe(PERMANENT);
      expect(locationOf(response)?.toString(), path).toBe(siteUrl(baseURL, target));
    }
  });

  test("LEGACY-URL-02 — /~witnesses goes to the wallet's when the wallet endpoint is set", async ({
    request,
    baseURL
  }) => {
    const endpoint = await walletEndpoint(request, baseURL);
    const response = await getUnfollowed(request, siteUrl(baseURL, '/~witnesses'));

    if (!endpoint) {
      expect(response.status()).toBe(404);
      expect(locationOf(response)).toBeNull();
      return;
    }
    const wallet = endpoint.replace(/\/+$/, '');
    const expected = wallet.startsWith('/') ? `${new URL(baseURL ?? '').origin}${wallet}` : wallet;
    expect(response.status()).toBe(PERMANENT);
    expect(locationOf(response)?.toString()).toBe(`${expected}/~witnesses`);
  });

  test("LEGACY-URL-03 — a mixed-case post URL ends on the post's canonical URL", async ({ request, baseURL }) => {
    for (const path of [`/@GTG/${PERMLINK}`, `/Hive-160391/@GTG/${PERMLINK}`]) {
      const response = await request.get(siteUrl(baseURL, path));
      expect(response.status(), path).toBe(200);
      expect(response.url(), path).toBe(siteUrl(baseURL, POST_PATH));
      expect(await response.text(), path).toContain('data-testid="article-title"');
    }
  });

  test('LEGACY-URL-04 — a URL the blog serves is not redirected', async ({ request, baseURL }) => {
    const response = await getUnfollowed(request, siteUrl(baseURL, POST_PATH));

    expect(response.status()).toBe(200);
    expect(locationOf(response)).toBeNull();
  });

  test('LEGACY-URL-05 — no Location leaves the site, whatever the path or host headers', async ({
    request,
    baseURL
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    const hostHeaders: Record<string, string>[] = [{}, { host: EVIL_HOST }, { 'x-forwarded-host': EVIL_HOST }];
    for (const headers of hostHeaders) {
      for (const path of [...UNSAFE_PATHS, '/@Gtg', '/@gtg/blog', '/login.html']) {
        const location = locationOf(await getUnfollowed(request, siteUrl(baseURL, path), headers));
        expect(location?.origin ?? origin, `${path} ${JSON.stringify(headers)}`).toBe(origin);
      }
    }
  });
});
