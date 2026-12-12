import type { Locator, Page } from '@playwright/test';

/**
 * The region the toasts show in. For about a second after a toast opens, Radix also copies its text
 * into a screen-reader-only status outside this region, so a page-wide `getByText` of a toast's text
 * can match twice. Looked up inside the region it matches the visible toast alone, and strict mode
 * still fails on two real toasts. Every locale's `notifications_region` ends in the F8 hotkey. Not
 * `getByRole`: an open modal dialog hides the region from the accessibility tree (`aria-hidden`).
 */
export const toastRegion = (page: Page): Locator => page.locator('[role="region"][aria-label$="(F8)"]');
