import type { Page } from '@playwright/test';

const RECORD = '__avatarNames';

/**
 * Records every accessible name (`aria-label`) the header's avatar button takes on the pages `page`
 * loads from now on, however briefly, from its first render; reset on every navigation.
 */
export async function recordAvatarNames(page: Page): Promise<void> {
  await page.addInitScript((record) => {
    const names: string[] = [];
    Object.assign(window, { [record]: names });
    new MutationObserver(() => {
      const name = document.querySelector('[data-testid="profile-avatar-button"]')?.getAttribute('aria-label');
      if (name && name !== names.at(-1)) names.push(name);
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label'] });
  }, RECORD);
}

/** The names `recordAvatarNames` recorded on the current page, in order */
export async function recordedAvatarNames(page: Page): Promise<string[]> {
  return page.evaluate((record) => (window as unknown as Record<string, string[]>)[record] ?? [], RECORD);
}
