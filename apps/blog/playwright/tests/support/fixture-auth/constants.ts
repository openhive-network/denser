/**
 * Shared constants for the fixture-mode auth seeder.
 *
 * Both `playwright.fixture.config.ts` (server side, via webServer.env) and
 * the seeder (test side, to produce matching sealed cookies) must agree on
 * these values, so they live here.
 */

/** APP_NAME drives iron-session's cookieName via `@smart-signer/lib/session`. */
export const FIXTURE_APP_NAME = 'blog';

/** Resulting iron-session cookie name for the blog app. */
export const FIXTURE_COOKIE_NAME = `${FIXTURE_APP_NAME}_session`;

/**
 * iron-session requires a password >= 32 chars. Fixture tests never exercise
 * real auth, so a fixed dummy value is fine — we just need the test-side
 * seeder and the app-side webServer to agree on it.
 */
export const FIXTURE_COOKIE_PASSWORD =
  'fixture-tests-dummy-cookie-password-not-a-secret';

/**
 * Posting key the seeder stores for the logged-in user, whatever
 * CI_TEST_USER_WIF_POSTING holds, so a signing flow completes instead of
 * stopping at the password dialog. Randomly generated and belonging to no
 * account on chain: the replay proxy answers the seeded account's recorded
 * authorities with its public key (FIXTURE_POSTING_PUBLIC_KEY) among the
 * posting keys (`servePostingKeyOf`), so the signers' key check takes it as
 * the account's own.
 * Fixture tests intercept every broadcast.
 */
export const FIXTURE_POSTING_WIF = '5Jp5Ei5K5Yg8BpALHRsS1bnfsWu7oLUAUk77CinpCbHDsCTeJrR';

/** The public key of FIXTURE_POSTING_WIF */
export const FIXTURE_POSTING_PUBLIC_KEY = 'STM8HD6C422sXmTgR7DsR8XFufQEYesNHYLGAZ2co6s1WtUSnafcM';

/** A posting key of no account: saved as an account's, it is one the account has replaced meanwhile */
export const STRANGER_WIF = '5JiSyXzJvAUH7y8uyrP1aWMMi19beTmLdZ9GBBfz3UzuTQw7ZBk';

/**
 * Client secret of the `denser` OAuth client (openhive.chat), which the app
 * registers only when DENSER_SERVER_OAUTH_OPENHIVE_CHAT_SECRET is set. A test
 * constant like the cookie password: the fixture server and the spec playing
 * the client must agree on it.
 */
export const FIXTURE_OAUTH_CLIENT_SECRET =
  'fixture-tests-dummy-oauth-client-secret-not-a-secret';
