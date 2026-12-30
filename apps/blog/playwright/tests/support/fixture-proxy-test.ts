import { test as base, expect, type BrowserContext } from '@playwright/test';
import {
  createFixtureProxy,
  createReplayProxy,
  hasFixtures,
  type IFixtureProxyHandle
} from './mock-server';
import { seedAuthCookie } from './fixture-auth/seeder';
import { appendMissShard } from './fixture-misses/miss-log';
import type { IBlogServerSpec } from './apiSetsNodes';
import type { User } from '@smart-signer/types/common';

/**
 * Playwright test extension that automatically sets up a fixture proxy
 * (record or replay) for an entire spec file — so individual specs don't
 * need to repeat beforeAll/afterAll boilerplate.
 *
 * Usage in a spec file:
 *
 * ```ts
 * import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
 *
 * test.use({ fixtureTestName: 'sidebar' });
 *
 * test.describe('Sidebar tests', () => {
 *   test('is visible', async ({ page }) => {
 *     await page.goto('/');
 *     // ...
 *   });
 * });
 * ```
 *
 * Modes:
 * - Record:  FIXTURE_MODE=record pnpm --filter @hive/blog test:fixture
 * - Replay:  pnpm --filter @hive/blog test:fixture  (default)
 */

export type FixtureProxyWorkerFixtures = {
  /** Name of the test group — used as the fixture directory name. Required. */
  fixtureTestName: string;
  /** Port for the proxy server. Defaults to 8200. */
  fixturePort: number;
  /** The running proxy handle. Auto-started per worker; tests rarely need to touch it. */
  fixtureProxy: IFixtureProxyHandle;
  /** The blog server with the feed cache on (support/feed-cache-server.ts); unset when none runs. */
  feedCacheBaseURL: string | undefined;
  /** The blog server reading from the hivemind REST stub (support/hivemindRestStub.ts); unset when none runs. */
  hivemindRestBaseURL: string | undefined;
  /** The blog server whose API endpoint lacks lite.* (support/apiSetsNodes.ts); unset when none runs. */
  apiSetsBaseURL: string | undefined;
  /**
   * The server at `apiSetsBaseURL`, when the spec starts it once its nodes are up instead of the
   * config's webServer starting it before them (support/apiSetsNodes.ts).
   */
  apiSetsServer: IBlogServerSpec | undefined;
  /** The blog server with lite accounts off, which liteOff.spec.ts starts (support/apiSetsNodes.ts); unset when none can run. */
  liteOffServer: IBlogServerSpec | undefined;
  /** Where `liteOffServer` serves the blog. */
  liteOffBaseURL: string | undefined;
  /** The blog run with several workers, which clusterLauncher.spec.ts starts (support/apiSetsNodes.ts); unset when none can run. */
  clusterServer: IBlogServerSpec | undefined;
  /** Where `clusterServer` serves the blog. */
  clusterBaseURL: string | undefined;
};

export type FixtureAuthTestFixtures = {
  /** Auto: attributes the proxy's replay MISSes to the running spec (see fixture-misses/). */
  missLog: void;
  /**
   * If set, a sealed iron-session cookie is injected into the test context
   * before the page is given to the test. `{}` seeds the default test user
   * (CI_TEST_USER env or "guest4test"); pass a Partial<User> to override
   * individual fields. Leave undefined for anonymous tests.
   */
  authenticatedUser: Partial<User> | undefined;
  /**
   * Whether the seeded user has mute or blacklist lists of its own (see
   * `seedAuthCookie`). Default true: every read sends the username.
   */
  authenticatedUserHasOwnLists: boolean;
  /**
   * Whether signing out asks about the posting key the seeder saves in plaintext (see
   * `seedAuthCookie`). Default false: a click on Logout forgets it first.
   */
  authenticatedUserAsksAboutSavedKey: boolean;
};

export const isRecordMode = process.env.FIXTURE_MODE === 'record';

// The fixture config leaves REACT_APP_AI_DOMAIN unset, so the app uses its default.
const AI_DOMAIN_ORIGIN = new URL(process.env.REACT_APP_AI_DOMAIN || 'https://api.hive.blog').origin;

/**
 * The site header's HiveSense probe goes to the AI domain, not the fixture proxy.
 * Answer every hivesense call there with an empty document (AI search off), so no
 * spec depends on the production service or on egress. A spec that needs another
 * answer routes it with `page.route`, which takes precedence over this.
 */
const stubHiveSense = (context: BrowserContext) =>
  context.route(
    (url) => url.origin === AI_DOMAIN_ORIGIN && url.pathname.startsWith('/hivesense-api/'),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{}',
        headers: { 'access-control-allow-origin': '*' }
      })
  );

export const test = base.extend<FixtureAuthTestFixtures, FixtureProxyWorkerFixtures>({
  fixtureTestName: ['', { option: true, scope: 'worker' }],
  fixturePort: [8200, { option: true, scope: 'worker' }],
  feedCacheBaseURL: [undefined, { option: true, scope: 'worker' }],
  hivemindRestBaseURL: [undefined, { option: true, scope: 'worker' }],
  apiSetsBaseURL: [undefined, { option: true, scope: 'worker' }],
  apiSetsServer: [undefined, { option: true, scope: 'worker' }],
  liteOffServer: [undefined, { option: true, scope: 'worker' }],
  liteOffBaseURL: [undefined, { option: true, scope: 'worker' }],
  clusterServer: [undefined, { option: true, scope: 'worker' }],
  clusterBaseURL: [undefined, { option: true, scope: 'worker' }],

  fixtureProxy: [
    async ({ fixtureTestName, fixturePort }, use) => {
      if (!fixtureTestName) {
        throw new Error(
          'fixtureTestName is required. Call test.use({ fixtureTestName: "my-test" }) ' +
            'at the top of your spec file.'
        );
      }

      let proxy: IFixtureProxyHandle;

      if (isRecordMode) {
        // Allow operator to override the upstream API host. Default kept as
        // api.hive.blog so existing record runs keep working; set
        // FIXTURE_UPSTREAM=api.openhive.network when api.hive.blog is down.
        const target = process.env.FIXTURE_UPSTREAM;
        proxy = await createFixtureProxy(fixtureTestName, {
          port: fixturePort,
          ...(target ? { target } : {})
        });
      } else {
        if (!hasFixtures(fixtureTestName)) {
          throw new Error(
            `No fixtures for "${fixtureTestName}". ` +
              `Run with FIXTURE_MODE=record first to capture them.`
          );
        }
        proxy = await createReplayProxy(fixtureTestName, { port: fixturePort });
      }

      await use(proxy);

      await proxy.close();
    },
    { scope: 'worker', auto: true }
  ],

  missLog: [
    async ({ fixtureProxy }, use, testInfo) => {
      await use();
      const misses = fixtureProxy.drainMisses();
      // A failed attempt already fails or retries the run; its misses
      // (often from an aborted flow) would only make the baseline flaky.
      if (isRecordMode || testInfo.status !== testInfo.expectedStatus) return;
      // The spec whose recording served the test (relative to testDir): testInfo.file is where test()
      // was called, which for testI18nRoutes is a shared helper.
      appendMissShard(testInfo.titlePath[0], misses);
    },
    { auto: true }
  ],

  authenticatedUser: [undefined, { option: true }],
  authenticatedUserHasOwnLists: [true, { option: true }],
  authenticatedUserAsksAboutSavedKey: [false, { option: true }],

  context: async (
    { context, fixtureProxy, authenticatedUser, authenticatedUserHasOwnLists, authenticatedUserAsksAboutSavedKey },
    use
  ) => {
    // Every API call goes to the local fixture proxy, so the suite needs no
    // network — but on a host without one (e.g. `docker run --network none`)
    // Chromium reports navigator.onLine === false, and React Query then pauses
    // every query and mutation: nothing ever reaches the proxy. Report online.
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'onLine', {
        configurable: true,
        get: () => true
      });
    });
    await stubHiveSense(context);
    let restorePostingKey = () => {};
    if (authenticatedUser !== undefined) {
      const { username } = await seedAuthCookie(
        context,
        authenticatedUser,
        authenticatedUserHasOwnLists,
        authenticatedUserAsksAboutSavedKey
      );
      // The seeded key belongs to no account: answered as one of the signed-in account's own
      restorePostingKey = fixtureProxy.servePostingKeyOf(username);
    }
    await use(context);
    restorePostingKey();
  }
});

export { expect };
