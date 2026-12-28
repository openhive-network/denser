import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { BASELINE_SECURITY_HEADERS, BUNDLED_WORKER_CSP, baselineHeadersOf } from '../support/csp';
import { PostPage } from '../support/pages/postPage';
import { highlightedBlocks, plainBlocks } from '../support/syntaxHighlightContext';
import { startUrlKeyedCache } from '../support/urlKeyedCache';

/**
 * The highlight worker's script carries the bundled-worker CSP whatever request asks for it, so a
 * cache keyed by URL cannot hand browsers a copy whose policy stops the worker.
 *
 * The rule (BUNDLED_WORKER_SCRIPT_SOURCE in packages/middleware/baseline-headers.js) matches a file
 * name the bundler chooses. These tests take the URL from the worker the page really starts, so
 * they fail when a Next.js upgrade renames it; the rule and its caddy copy then need the new name.
 *
 * Fixtures: `syntaxHighlightDeferredJs` (see syntaxHighlightDeferredJs.spec.ts).
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- syntaxHighlightWorkerCsp
 */

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-28-jump-starter-kit';
const CHUNK_PATTERN = /\/_next\/static\/chunks\/[^"'\s\\]+\.js/;
/** `Sec-Fetch-Dest` of the requests for one file: none (a crawler, a script), a script's, a worker's. */
const REQUEST_HEADERS: Record<string, string>[] = [
  {},
  { 'sec-fetch-dest': 'script' },
  { 'sec-fetch-dest': 'worker' }
];

test.use({ fixtureTestName: 'syntaxHighlightDeferredJs', authenticatedUser: {} });

/** Opens the post at `origin` and gives the path (with its query) of the highlight worker's script. */
async function openPostAndGetWorkerPath(page: Page, origin: string): Promise<string> {
  const started = page.waitForEvent('worker', (worker) =>
    new URL(worker.url()).pathname.includes('/_next/static/')
  );
  await page.goto(`${origin}${POST_PATH}`);
  const { pathname, search } = new URL((await started).url());
  return pathname + search;
}

/** Expects the script at `path` to carry `csp` with every one of REQUEST_HEADERS. */
async function expectCspOnEveryRequest(request: APIRequestContext, path: string, csp: string): Promise<void> {
  for (const headers of REQUEST_HEADERS) {
    const response = await request.get(path, { headers });
    const asked = `${path} ${JSON.stringify(headers)}`;
    expect(response.status(), asked).toBe(200);
    expect(baselineHeadersOf(response.headers()), asked).toEqual({
      ...BASELINE_SECURITY_HEADERS,
      'content-security-policy': csp
    });
  }
}

test('HL-CSP-01 — the worker script has its own CSP on every request, other chunks the baseline', async ({
  page,
  baseURL
}) => {
  const workerPath = await openPostAndGetWorkerPath(page, baseURL ?? '');
  await expectCspOnEveryRequest(page.request, workerPath, BUNDLED_WORKER_CSP);

  const chunkPath = CHUNK_PATTERN.exec(await (await page.request.get(POST_PATH)).text())?.[0] ?? '';
  expect(chunkPath, 'a chunk the page loads').not.toBe('');
  await expectCspOnEveryRequest(
    page.request,
    chunkPath,
    BASELINE_SECURITY_HEADERS['content-security-policy']
  );
});

test('HL-CSP-02 — a missing name the worker rule matches is not answered with HTML', async ({ request }) => {
  for (const name of ['turbopack-worker-missing.js', 'missing.js']) {
    const response = await request.get(`/_next/static/chunks/${name}`);
    expect(response.status(), name).toBe(404);
    expect(response.headers()['content-type'] ?? '', name).not.toContain('html');
  }
});

test('HL-CSP-03 — behind a cache keyed by URL that a plain GET filled, the browser highlights the blocks', async ({
  page,
  baseURL
}) => {
  const workerPath = await openPostAndGetWorkerPath(page, baseURL ?? '');
  const cache = await startUrlKeyedCache(baseURL ?? '');
  try {
    expect((await page.request.get(`${cache.origin}${workerPath}`)).status()).toBe(200);
    expect(cache.hits(workerPath), 'the plain GET filled the cache').toBe(0);

    expect(await openPostAndGetWorkerPath(page, cache.origin)).toBe(workerPath);
    const body = new PostPage(page).articleBody;
    await expect(
      highlightedBlocks(body).filter({ hasText: 'class Service37 extends BaseService' })
    ).toHaveCount(1, {
      timeout: 15_000
    });
    await expect(plainBlocks(body)).toHaveCount(0);
    expect(cache.hits(workerPath), 'the browser got the copy the plain GET left').toBeGreaterThan(0);
  } finally {
    await cache.close();
  }
});
