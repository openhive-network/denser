import fs from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';
import { startBlogServer, type IBlogServer } from '../support/apiSetsNodes';

/**
 * Lite accounts turned off (`REACT_APP_LITE_ENABLED=no`) on a node that serves `lite.*`: the
 * `liteOff` recording is postDetail's post plus a lite-aware `lite.get_info` answer, so a lite-on
 * site would read the post through `lite.*`. The browser holds a lite identity from earlier.
 *
 *   LITE-OFF-01 – server and browser off (a server started with the setting, its __ENV.js saying it
 *                 too): the post renders from bridge.*, neither the server nor the browser asks the
 *                 node any lite.* method, no /api/lite-reply or /api/lite-gateway request is made,
 *                 the header shows no lite menu and the stored identity stays in storage
 *   LITE-OFF-02 – only the browser's setting off (__ENV.js): the browser asks no lite.* method and no
 *                 /api/lite-reply, shows no lite menu, and a body link titled with a lite id gets
 *                 no lite pill
 *   LITE-OFF-03 – the setting unset: the server asks the node lite.get_info, the stored identity's
 *                 menu is shown and the pill is drawn, as before the setting existed
 *
 * Replay-only: `liteOff` is an overlay of postDetail (see its _index.json).
 * Replay:  pnpm --filter @hive/blog test:fixture liteOff
 */

test.use({ fixtureTestName: 'liteOff' });
test.describe.configure({ mode: 'serial' });
test.skip(isRecordMode, 'liteOff is built from other recordings, not recorded');

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit/';
const POST_RECORDING = path.resolve(__dirname, '..', 'mock', 'fixtures', 'postDetail', '0001-bridge.get_post.json');
const API_NODE = 'http://localhost:8200';
const LITE_IDENTITY_KEY = 'lite-identity';
const STORED_IDENTITY = JSON.stringify({
  value: {
    name: 'quiet-otter-101',
    ownerPublicKey: 'STM6owner',
    postingPublicKey: 'STM6posting',
    postingWif: '5posting',
    registered: true,
    createdAt: '2026-11-01T00:00:00.000Z'
  },
  expiresAt: null,
  createdAt: Date.parse('2026-11-01T00:00:00.000Z')
});

const recordedTitle = (): string => {
  const raw: { response: { result: { title: string } } } = JSON.parse(fs.readFileSync(POST_RECORDING, 'utf-8'));
  return raw.response.result.title;
};

const isLiteCall = ({ method }: { method: string }): boolean => method.startsWith('lite.');

/** Turns lite accounts off in the browser by its __ENV.js, as an operator's setting would. */
const turnLiteOffInBrowser = (page: Page) =>
  page.route('**/__ENV.js*', async (route) => {
    const response = await route.fetch();
    const body = `${await response.text()}\nObject.assign(window.__ENV, { REACT_APP_LITE_ENABLED: 'no' });\n`;
    await route.fulfill({ response, body });
  });

/** The browser's own lite.* calls to the API node and its lite relay requests, as they are made. */
const recordBrowserLiteRequests = (page: Page) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (/\/api\/lite-(reply|gateway)/.test(url)) requests.push(url);
    if (!url.startsWith(API_NODE) || request.method() !== 'POST') return;
    const body: unknown = request.postDataJSON();
    for (const call of Array.isArray(body) ? body : [body]) {
      if (typeof call === 'object' && call !== null && 'method' in call && String(call.method).startsWith('lite.')) {
        requests.push(String(call.method));
      }
    }
  });
  return requests;
};

/** The content the stylesheet gives a body link titled with a lite id (its pill), or `none`. */
const litePillContent = (page: Page) =>
  page.evaluate(() => {
    const body = document.querySelector('.prose');
    if (!body) return 'no body';
    let link = body.querySelector<HTMLAnchorElement>('a[data-lite-probe]');
    if (!link) {
      link = document.createElement('a');
      link.href = '#';
      link.title = 'did:lite:quiet-otter-101';
      link.dataset.liteProbe = '';
      link.textContent = '@quiet-otter-101';
      body.appendChild(link);
    }
    return getComputedStyle(link, '::after').content;
  });

const openPost = async (page: Page, url: string) => {
  await page.addInitScript(
    ([key, value]) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
    },
    [LITE_IDENTITY_KEY, STORED_IDENTITY]
  );
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const postPage = new PostPage(page);
  await postPage.waitForPostHydration();
  await expect(postPage.articleTitle).toHaveText(recordedTitle());
  await page.waitForLoadState('networkidle');
};

let server: IBlogServer | undefined;

test.afterAll(async () => {
  await server?.close();
});

test('LITE-OFF-01: with lite accounts off a post page reads bridge.* and makes no lite request', async ({
  page,
  fixtureProxy,
  liteOffServer,
  liteOffBaseURL
}) => {
  if (!liteOffServer || !liteOffBaseURL) return test.skip(true, 'no blog server with lite accounts off can be started here');
  server ??= await startBlogServer(liteOffServer);
  await turnLiteOffInBrowser(page);
  const browserRequests = recordBrowserLiteRequests(page);
  const liteCalls = fixtureProxy.countRequests(isLiteCall);
  try {
    await openPost(page, `${liteOffBaseURL}${POST_PATH}`);

    expect(liteCalls.count(), 'lite.* calls of the server and the browser').toBe(0);
    expect(browserRequests).toEqual([]);
    await expect(page.locator('html')).toHaveAttribute('data-lite', 'off');
    await expect(page.getByTestId('lite-identity-button')).toHaveCount(0);
    expect(await page.evaluate((key) => window.localStorage.getItem(key), LITE_IDENTITY_KEY)).toBe(STORED_IDENTITY);
  } finally {
    liteCalls.stop();
  }
});

test("LITE-OFF-02: the browser's setting off keeps the browser from every lite request and badge", async ({
  page
}) => {
  await turnLiteOffInBrowser(page);
  const browserRequests = recordBrowserLiteRequests(page);
  await openPost(page, POST_PATH);

  expect(browserRequests).toEqual([]);
  await expect(page.getByTestId('lite-identity-button')).toHaveCount(0);
  await expect.poll(() => litePillContent(page)).toBe('none');
});

test('LITE-OFF-03: with the setting unset the lite feature runs as before', async ({ page, fixtureProxy }) => {
  const liteInfoCalls = fixtureProxy.countRequests(({ method }) => method === 'lite.get_info');
  try {
    await openPost(page, POST_PATH);

    expect(liteInfoCalls.count()).toBeGreaterThan(0);
    await expect(page.getByTestId('lite-identity-button')).toBeVisible();
    expect(await litePillContent(page)).not.toBe('none');
  } finally {
    liteInfoCalls.stop();
  }
});
