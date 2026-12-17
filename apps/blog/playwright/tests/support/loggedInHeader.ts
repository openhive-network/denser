import { expect, type Page } from '@playwright/test';
import { TIMEOUTS } from './constants';

/**
 * Waits until the page has hydrated on the logged-in branch.
 *
 * `login-btn` being hidden does not prove that: `main-bar.tsx` renders a
 * skeleton in its place until `isClient`, so the check passes against the
 * server HTML, and `useUserCore` reports the logged-out user until hydration
 * (signed-in controls render their anonymous, DialogLogin-wrapped branch).
 * The header's `profile-avatar-button` renders only once the client reads
 * `user.isLoggedIn`, on every viewport (phones included).
 */
export async function expectLoggedInHydrated(page: Page): Promise<void> {
  await expect(page.getByTestId('profile-avatar-button')).toBeVisible({
    timeout: TIMEOUTS.HYDRATION
  });
  await expect(page.getByTestId('login-btn')).toBeHidden();
}
