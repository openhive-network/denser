import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { API_SET_TAB, HealthcheckerPage } from '../support/pages/healthcheckerPage';
import { setUiLocale } from '../../../../../playwright/support/i18n-layout';

/**
 * /healthchecker renders the per-API-set node switch from @hiveio/healthchecker-component.
 * A component build that bundles its own React JSX runtime throws during module
 * evaluation under the app's React and the route answers 500; a broken client
 * bundle surfaces as a page or console error instead. Both fail here.
 *
 * The page probes the nodes (public API nodes among them) only once "Check the nodes"
 * is pressed, so loading it makes no probe. Were it to start probing on load, the
 * requests to the public nodes, unreachable offline, would fail and the console
 * assertion below would report them.
 *
 * HC-02: the component always renders its "Add Custom Node" form, which the app hides (the
 * browser engine refuses custom nodes); the sets' ranked nodes stay visible.
 *
 * HC-03: a node's reason is in the page's language, except the node's own text.
 *
 * Record:  FIXTURE_MODE=record pnpm exec playwright test --config=playwright.fixture.config.ts healthchecker
 * Replay:  pnpm --filter @hive/blog test:fixture -- healthchecker
 */

test.use({ fixtureTestName: 'healthchecker' });

test.describe('Healthchecker page — renders under the app React', () => {
  test('HC-01 — /healthchecker answers 200 and renders the per-set node switch with no errors', async ({
    page
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[console] ${msg.text()}`);
    });
    const healthcheckerPage = new HealthcheckerPage(page);

    const response = await page.goto('/healthchecker');
    expect(response?.status()).toBe(200);

    await expect(healthcheckerPage.pageTitle).toHaveText('API switch and HealthChecker');
    await expect(healthcheckerPage.checkToggle).toBeVisible();
    await healthcheckerPage.validateTabIsActive(API_SET_TAB.core);
    await expect(healthcheckerPage.nodeCards.first()).toBeVisible();
    await expect(healthcheckerPage.selection).toHaveText('Automatic choice');

    await healthcheckerPage.switchToTab(API_SET_TAB.hivesense);
    await expect(healthcheckerPage.nodeCards.first()).toBeVisible();

    // Let the client settle so late errors (effects, lazy chunks) are caught;
    // capped because the page may keep polling and never go fully idle.
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    if (isRecordMode) return;
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('HC-02 — the custom-node form is hidden while every set keeps its ranked nodes', async ({ page }) => {
    const healthcheckerPage = new HealthcheckerPage(page);

    await page.goto('/healthchecker');
    await healthcheckerPage.validatePageIsLoaded();
    for (const title of [API_SET_TAB.core, API_SET_TAB.hivesense]) {
      await healthcheckerPage.switchToTab(title);
      await expect(healthcheckerPage.nodeCards.first()).toBeVisible();
      await expect(healthcheckerPage.selection).toBeVisible();
      // Still rendered: a form hidden is told apart from one the package no longer renders.
      await expect(healthcheckerPage.customNodeInput).toHaveCount(1);
      await expect(healthcheckerPage.customNodeInput).toBeHidden();
    }
  });

  test('HC-03 — an unsupported node gives its reason in Polish, and its own text as it came', async ({
    page,
    baseURL
  }) => {
    const notFoundNode = 'https://anyx.io';
    const apiLessNode = 'https://techcoderx.com';
    const nodeText = 'Could not find API database_api';
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    await page.route(
      // Every node, the fixture proxy included: it has no recording of the probes and checks.
      (url) => url.origin !== new URL(baseURL ?? '').origin,
      (route) =>
        new URL(route.request().url()).origin === apiLessNode
          ? route.fulfill({
              headers,
              json: { jsonrpc: '2.0', id: 1, error: { code: -32601, message: nodeText } }
            })
          : route.fulfill({ status: 404, headers, body: 'nothing here' })
    );
    await setUiLocale(page.context(), 'pl', baseURL);
    const healthcheckerPage = new HealthcheckerPage(page);

    await page.goto('/healthchecker');
    await healthcheckerPage.checkToggle.click();

    await expect(healthcheckerPage.nodeCard(notFoundNode)).toContainText('HTTP 404: nie znaleziono metody');
    await expect(healthcheckerPage.nodeCard(apiLessNode)).toContainText(nodeText);
  });
});
