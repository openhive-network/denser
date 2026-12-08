import fs from 'fs';
import path from 'path';
import type { Page, Route } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';

/**
 * A post body from the browser's query longer than the chain takes (64 KB) is a read error, not a
 * render: the page keeps the server's rendering and stays responsive.
 *
 *   OVERSIZED-01 – an oversized body from the browser's post query is not rendered
 */

test.use({ fixtureTestName: 'postDetail' });

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit/';
const OVERSIZED_MARKER = 'OVERSIZED-BODY-MARKER';
/** More than the chain's 64 KB of body. */
const OVERSIZED_BODY = `${OVERSIZED_MARKER} ${'word '.repeat(20_000)}`;
const MAX_UNRESPONSIVE_MS = 1_000;
const PAST_STALE_TIME = '05:00';
const QUIET_PERIOD_MS = 3_000;
const POST_METHODS = new Set(['bridge.get_post', 'bridge.get_post_v2']);
const POST_RECORDING = path.resolve(__dirname, '..', 'mock', 'fixtures', 'postDetail', '0001-bridge.get_post.json');

/** The recorded post with OVERSIZED_BODY as its body. */
const oversizedPost = (): unknown => {
  const recording: { response: { result: Record<string, unknown> } } = JSON.parse(
    fs.readFileSync(POST_RECORDING, 'utf-8')
  );
  return { ...recording.response.result, body: OVERSIZED_BODY };
};

/** JSON-RPC request of the browser, if `route` is one. */
const rpcRequestOf = (route: Route): { method: string; id?: unknown } | undefined => {
  const request = route.request();
  if (request.method() !== 'POST') return undefined;
  try {
    const body: { method?: unknown; id?: unknown } | null = request.postDataJSON();
    return typeof body?.method === 'string' ? { method: body.method, id: body.id } : undefined;
  } catch {
    return undefined;
  }
};

/** Answers the browser's reads of the post with the oversized post, on whichever node they go to, counting them. */
async function serveOversizedPost(page: Page): Promise<{ answered: () => number }> {
  let answered = 0;
  const post = oversizedPost();
  await page.route('**/*', async (route: Route) => {
    const rpc = rpcRequestOf(route);
    if (!rpc || !POST_METHODS.has(rpc.method)) return route.fallback();
    answered += 1;
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { jsonrpc: '2.0', id: rpc.id ?? 1, result: post }
    });
  });
  return { answered: () => answered };
}

/** Returns to the tab past the post query's staleTime, so the browser reads the post again. */
async function returnToTabLater(page: Page): Promise<void> {
  await page.clock.fastForward(PAST_STALE_TIME);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
}

test.describe('Oversized post body (fixture-based)', () => {
  test('OVERSIZED-01: an oversized body from the browser post query is not rendered', async ({ page }) => {
    const postPage = new PostPage(page);
    await page.clock.install();
    await page.goto(POST_PATH, { waitUntil: 'domcontentloaded' });
    await postPage.waitForPostHydration();
    await expect(postPage.articleBody).toBeVisible();
    await page.waitForLoadState('networkidle');
    const served = await serveOversizedPost(page);

    await returnToTabLater(page);
    await expect.poll(served.answered).toBeGreaterThan(0);
    // Let through, the body shows within a second of its answer.
    await page.waitForTimeout(QUIET_PERIOD_MS);

    // The page still answers at once: no render of the body holds its main thread.
    const startedAt = Date.now();
    await page.evaluate(() => document.title);
    expect(Date.now() - startedAt).toBeLessThan(MAX_UNRESPONSIVE_MS);
    await expect(postPage.articleTitle).toBeVisible();
    await expect(postPage.articleBody).toBeVisible();
    await expect(page.getByText(OVERSIZED_MARKER)).toHaveCount(0);
  });
});
