import type { Server } from 'node:http';
import { test, expect } from '@playwright/test';
import { WALLET_BASE_PATH } from '../support/basePath';
import { STUB_ACCOUNT, logInAsStubAccount, startWalletApiStub } from '../support/walletApiStub';

/**
 * At 360 px a logged-in reader's header (the Proposals and Witnesses links, the avatar and the menu
 * button) fits the viewport in the longer locales: the links truncate rather than push the menu
 * button out and scroll the page sideways, and their title gives the full text. The test image has
 * only one narrow sans font, so the header is also measured with extra letter spacing, standing in
 * for wider system fonts (DejaVu Sans).
 */

const HYDRATION_TIMEOUT = 30_000;
const VIEWPORT = { width: 360, height: 800 };
/** About 19 % wider text, more than DejaVu Sans is over the test image's Liberation Sans. */
const WIDER_FONT_LETTER_SPACING = '0.1em';

let stub: Server;

test.beforeAll(async () => {
  stub = await startWalletApiStub();
});

test.afterAll(async () => {
  await new Promise((resolve) => stub.close(resolve));
});

test.use({ viewport: VIEWPORT });

// As anonymousNoWasm.spec.ts: without a network Chromium reports offline and React Query pauses.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => true
    });
  });
});

for (const lang of ['pl', 'ru', 'fr', 'en'] as const) {
  test(`WALLET-HEADER-FIT-01 — the logged-in ${lang} header fits a 360 px phone`, async ({
    page,
    context,
    baseURL
  }) => {
    await context.addCookies([{ name: 'NEXT_LOCALE', value: lang, url: baseURL }]);
    await logInAsStubAccount(page);
    await page.goto(`${WALLET_BASE_PATH}/@${STUB_ACCOUNT}/transfers`);

    const header = page.locator('header').first();
    await expect(header.locator(`a[href$="/~witnesses"]`)).toBeVisible({ timeout: HYDRATION_TIMEOUT });
    await expect(page.getByTestId('profile-avatar-button')).toBeVisible();

    for (const path of ['/proposals', '/~witnesses']) {
      const link = header.locator(`a[href$="${path}"]`);
      await expect(link).toHaveText(/\S/);
      await expect(link).toHaveAttribute('title', (await link.textContent()) ?? '');
    }

    await page.addStyleTag({ content: `header { letter-spacing: ${WIDER_FONT_LETTER_SPACING}; }` });

    const menuButton = await page.getByTestId('nav-sidebar-menu-button').boundingBox();
    expect(menuButton).not.toBeNull();
    expect((menuButton?.x ?? 0) + (menuButton?.width ?? 0)).toBeLessThanOrEqual(VIEWPORT.width);
    const scroll = await page.evaluate(() => ({
      header: document.querySelector('header')?.scrollWidth ?? 0,
      document: document.documentElement.scrollWidth
    }));
    expect(scroll.header).toBeLessThanOrEqual(VIEWPORT.width);
    expect(scroll.document).toBeLessThanOrEqual(VIEWPORT.width);
  });
}
