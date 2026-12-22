import { expect, test, type Page } from '@playwright/test';

/** The sign-in dialog's fields, as the blog's and the wallet's login forms name them. */
const SIGN_IN_DIALOG = `
  <div role="dialog" aria-label="Sign in" data-testid="login-dialog">
    <input aria-label="Username" data-testid="username-input" />
    <input type="password" aria-label="Safe storage password" data-testid="password-input" />
    <input type="password" aria-label="WIF posting private key" data-testid="wif-input" />
    <button type="button">Sign in</button>
  </div>`;

async function typeCredentials(page: Page) {
  const wif = process.env.CI_TEST_USER_WIF_POSTING;
  const password = process.env.SECRET_CHECK_SAFE_STORAGE_PASSWORD;
  if (!wif || !password) throw new Error('the check passes the key and the password in the environment');

  await page.setContent(SIGN_IN_DIALOG);
  await page.getByTestId('username-input').fill('denserautotest0');
  await page.getByTestId('password-input').fill(password);
  await page.getByTestId('wif-input').fill(wif);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('a sign-in that passes keeps no trace', async ({ page }) => {
  await typeCredentials(page);
  await expect(page.getByTestId('login-dialog')).toBeVisible();
});

test('a sign-in whose dialog stays open fails an assertion', async ({ page }) => {
  await typeCredentials(page);
  await expect(page.getByTestId('login-dialog')).toBeHidden({ timeout: 1000 });
});

test('a sign-in that throws leaves the page snapshot', async ({ page }) => {
  await typeCredentials(page);
  throw new Error('sign-in did not finish');
});

test('a later test runs until the job is killed', async () => {
  test.skip(!process.env.SECRET_CHECK_HANG, 'only the killed-run check hangs here');
  test.setTimeout(0);
  await new Promise(() => {});
});
