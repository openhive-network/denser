import fs from 'fs';
import path from 'path';
import type { Page, Route } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';
import enBlog from '../../../locales/en/common_blog.json';

/**
 * A post body from the browser's query past the browser's render cap (1 MiB) is not rendered: a
 * notice stands in its place and the page stays responsive. A body that grew past a transaction's
 * 64 KB by edits, as stored posts do, renders.
 *
 *   OVERSIZED-01 – a body past the render cap from the browser's post query shows the notice
 *   OVERSIZED-02 – a body grown past 64 KB by edits renders
 */

test.use({ fixtureTestName: 'postDetail' });

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit/';
const OVERSIZED_MARKER = 'OVERSIZED-BODY-MARKER';
/** More than the browser's 1 MiB render cap. */
const OVERSIZED_BODY = `${OVERSIZED_MARKER} ${'word '.repeat(220_000)}`;
const GROWN_MARKER = 'GROWN-BODY-MARKER';
/** As long as venuspcs/my-life-story-…, whose body grew to 92837 UTF-16 units by edits. */
const GROWN_BODY = `${GROWN_MARKER} `.padEnd(92_837, 'word ');
const MAX_UNRESPONSIVE_MS = 1_000;
const PAST_STALE_TIME = '05:00';
const QUIET_PERIOD_MS = 3_000;
const POST_METHODS = new Set(['bridge.get_post', 'bridge.get_post_v2']);
const POST_RECORDING = path.resolve(__dirname, '..', 'mock', 'fixtures', 'postDetail', '0001-bridge.get_post.json');

/** The recorded post with `body` as its body. */
const postWithBody = (body: string): unknown => {
  const recording: { response: { result: Record<string, unknown> } } = JSON.parse(
    fs.readFileSync(POST_RECORDING, 'utf-8')
  );
  return { ...recording.response.result, body };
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

/** Answers the browser's reads of the post with the post of `body`, on whichever node they go to, counting them. */
async function servePostWithBody(page: Page, body: string): Promise<{ answered: () => number }> {
  let answered = 0;
  const post = postWithBody(body);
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

/** Opens the post with the browser's clock installed, waiting until its reads have settled. */
async function openPost(page: Page, postPage: PostPage): Promise<void> {
  await page.clock.install();
  await page.goto(POST_PATH, { waitUntil: 'domcontentloaded' });
  await postPage.waitForPostHydration();
  await expect(postPage.articleBody).toBeVisible();
  await page.waitForLoadState('networkidle');
}

test.describe('Oversized post body (fixture-based)', () => {
  test('OVERSIZED-01: a body past the render cap from the browser post query shows the notice', async ({ page }) => {
    const postPage = new PostPage(page);
    await openPost(page, postPage);
    const served = await servePostWithBody(page, OVERSIZED_BODY);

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
    await expect(postPage.articleBody.getByText(enBlog.post_content.body.too_long)).toBeVisible();
  });

  test('OVERSIZED-02: a body grown past 64 KB by edits renders', async ({ page }) => {
    const postPage = new PostPage(page);
    await openPost(page, postPage);
    const served = await servePostWithBody(page, GROWN_BODY);

    await returnToTabLater(page);
    await expect.poll(served.answered).toBeGreaterThan(0);

    await expect(postPage.articleBody.getByText(GROWN_MARKER)).toBeVisible();
    await expect(postPage.articleBody.getByText(enBlog.post_content.body.too_long)).toHaveCount(0);
  });
});
