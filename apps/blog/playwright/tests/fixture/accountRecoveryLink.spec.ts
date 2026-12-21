import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixture-proxy-test';

/**
 * The sidebar's "Stolen Account Recovery" item opens the external recovery tool the deployment
 * configures (REACT_APP_ACCOUNT_RECOVERY_URL, an absolute https URL) in a new tab, and is not there
 * without one. The setting is put in the `__ENV.js` the browser reads it from.
 */

test.use({ fixtureTestName: 'homepage' });

const RECOVERY_TOOL = 'https://recovery.example/start/';
const HYDRATION_TIMEOUT = 30_000;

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

/** Opens the sidebar once the page has hydrated, and returns its content. */
async function openSidebar(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const content = page.getByTestId('nav-sidebar-menu-content');
  // A click before hydration opens nothing, so retry until the sheet shows
  await expect(async () => {
    await page.getByTestId('nav-sidebar-menu-button').click();
    await expect(content).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: HYDRATION_TIMEOUT });
  return content;
}

test('RECOVERY-LINK-01 — with a recovery tool the sidebar item opens it in a new tab', async ({ page }) => {
  await configureRecoveryUrl(page, RECOVERY_TOOL);
  const content = await openSidebar(page);

  const item = content.getByRole('link', { name: 'Stolen Account Recovery' });
  await expect(item).toHaveAttribute('href', RECOVERY_TOOL);
  await expect(item).toHaveAttribute('target', '_blank');
  await expect(item).toHaveAttribute('rel', 'noopener noreferrer');
});

for (const value of [undefined, '', 'http://recovery.example/', '/recovery']) {
  test(`RECOVERY-LINK-02 — the setting ${JSON.stringify(value)} gives no sidebar item`, async ({ page }) => {
    await configureRecoveryUrl(page, value);
    const content = await openSidebar(page);

    await expect(content.getByRole('link', { name: 'Block Explorer' })).toBeVisible();
    await expect(content.getByText('Stolen Account Recovery')).toHaveCount(0);
    await expect(content.locator('a[href*="recover"]')).toHaveCount(0);
  });
}
