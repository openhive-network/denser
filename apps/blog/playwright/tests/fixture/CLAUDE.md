# Fixture-Mode Testing Guide

> **Keep this doc in sync.** If you change anything under
> `playwright/tests/support/fixture-auth/`, the interceptor stub list,
> the fixture-proxy, the seeder, the generator, or the record/replay
> workflow, update the affected section below in the same commit.
> Out-of-date guidance here is worse than no guidance — future agents
> trust what's written and waste a session rediscovering the truth.
>
> Rule of thumb: if you added a new gotcha during your session, add it
> to the Gotchas list. If you added a new recipe, add it to Recipes.
> If you touched anything in `fixture-auth/`, sanity-check the
> "How the pieces fit together" section against reality.

Playwright specs in this directory run fully offline: no chain, no real
signing, no live API. They pre-seed a logged-in user, stub broadcast-class
RPCs at the browser level, and replay all read-only chain data from
committed JSON fixtures. One test = one reproducible UI flow.

Use this guide when adding a new fixture test.

---

## Layout

```
apps/blog/
├── playwright.fixture.config.ts                           # Playwright config (webServer, env overrides)
└── playwright/tests/
    ├── fixture/                                           # the spec files (this directory)
    │   └── known-misses.json                              # baseline of accepted replay MISSes
    ├── mock/fixtures/<testName>/                          # recorded JSON-RPC pairs per test
    └── support/
        ├── fixture-proxy-test.ts                          # `test` + `expect` exports, worker-scope proxy
        ├── postVotingContext.ts                           # shared voter/post constants + hydration helpers
        ├── feed-cache-server.ts                           # port + TTLs of the feed-cache blog server (:3001)
        ├── pages/                                         # Page Object Models (use these, don't roll your own locators)
        ├── mock-server/fixture-proxy.ts                   # record/replay HTTP proxy on :8200
        ├── fixture-misses/                                # MISS log + global setup/teardown baseline check
        └── fixture-auth/
            ├── constants.ts                               # shared cookie name + dummy password, fixture account + posting key
            ├── fixture-posting-key.ts                     # withFixturePostingKey — the posting key in a recorded account read
            ├── seeder.ts                                  # seedAuthCookie — iron-session + observer cookies, localStorage
            ├── broadcast-interceptor.ts                   # page.route that stubs mutation RPCs
            └── generate-voted-variants.mjs                # fixture-dir post-processor
```

Config uses nine ports:

- `:3000` — the blog app (standalone Next.js server), server-side feed cache
  off (`DENSER_FEED_CACHE_TTL_S=0`), and the API node's `lite.get_info` asked
  before every post read (`DENSER_LITE_PROBE_TTL_S=0`): a recording made against
  a lite-aware node (`litePost`) answers it, every other one does not
- `:3001` — the same build again with the feed cache on and a TTL of a few
  seconds, and with the For You feed off (`FYP_API_URL` unset, which `:3000`
  sets); `feedCache.spec.ts` uses it, and `forYouFeed.spec.ts` FYP-05
  (`feedCacheBaseURL`)
- `:3002` — the same build reading feeds, profiles, communities, search, post
  discussions and follow lists from hivemind REST GETs (`HIVEMIND_REST_NODES`
  naming `:8201`); `hivemindRest*.spec.ts` use it (`hivemindRestBaseURL`)
- `:3003` — the same build with a node lacking `lite.*` (`:8209`) as its API
  endpoint and the fixture proxy as one more allowed node, so its API sets route
  `lite` apart from core and bridge; `apiSetsLite.spec.ts` uses it (`apiSetsBaseURL`).
  Every server runs with `DENSER_API_SETS_PROBING=off`: the API set engine's
  probes would be calls no recording has, so it learns from the app's own calls
- `:3005` — the same build with lite accounts off (`REACT_APP_LITE_ENABLED=no`),
  started by `liteOff.spec.ts` only when it runs (`liteOffServer`, `liteOffBaseURL`;
  unset in the AIDEV stack config). It serves the `__ENV.js` `:3000` wrote, so the
  spec turns the browser's setting off in that file as well
- `:3006` — the `:3005` server run by the images' launcher (`docker/cluster.mjs`)
  with `DENSER_WORKERS=3`, started by `clusterLauncher.spec.ts` only when it runs
  (`clusterServer`, `clusterBaseURL`; unset in the AIDEV stack config)
- `:8200` — the fixture proxy (record → mainnet; replay → committed JSON)
- `:8201` — the hivemind REST stub (`support/hivemindRestStub.ts`), started by
  `hivemindRest*.spec.ts` (`support/hivemindRestSpec.ts`): it answers each REST path with the JSON-RPC call it
  wraps, asked of the fixture proxy, so REST reads replay the same recordings
- `:8209` — the lite-less node (`support/apiSetsNodes.ts`), started by
  `apiSetsLite.spec.ts`: it answers `lite.*` "Api not found lite" and passes every
  other call to the fixture proxy

---

## How the pieces fit together

### Login state

The app's normal login flow signs a random-per-run transaction with a
posting WIF and POSTs to `/api/auth/login`, which calls
`database_api.verify_authority` on the chain. None of that replays
deterministically.

Instead, `seedAuthCookie(context)` (in `fixture-auth/seeder.ts`):

1. Seals an `IronSessionData` envelope with the dummy password from
   `fixture-auth/constants.ts` and injects it as the `blog_session`
   cookie, plus the `observer` cookie the real login sets. Satisfies
   server-side handlers (e.g. `/api/users/me`) and renders.
2. Runs an `addInitScript` that writes the same `User` into
   `localStorage['user']`. Without this, `useUserCore`'s
   `useQuery({initialData: () => getUser(), refetchOnMount: false})` locks the
   client into the anonymous state even with a valid cookie.
3. Writes `localStorage['wif.{username}@posting']` so `signer-wif.ts` signs
   without popping a password dialog: always `FIXTURE_POSTING_WIF`, never
   `CI_TEST_USER_WIF_POSTING`, which CI's jobs carry for the live e2e specs
   and which no recording's authorities hold. The signers check a signature's key against
   the account's authorities read from the node before anything is sent, so
   the key has to be one the account holds: for the test's length, the replay
   proxy serves every recorded `find_accounts` answer with
   `FIXTURE_POSTING_PUBLIC_KEY` among the signed-in account's posting keys
   (`fixtureProxy.servePostingKeyOf`, registered by `fixture-proxy-test.ts`).
   A click on Logout removes that
   entry first, so the sign-out does not ask about a saved key;
   `test.use({ authenticatedUserAsksAboutSavedKey: true })` keeps it for specs
   of that question (`keyProtection.spec.ts`).
4. Seeds the answer of the login-time list check
   (`transaction/lib/observer-lists.ts`): `localStorage['observer-own-lists-{username}']`,
   only when absent, so a list change during the test sticks. By default the
   user *has* lists of its own, so every read sends the username as the
   recordings expect and no check request (`bridge.get_follow_list` muted /
   blacklisted, `bridge.does_user_follow_any_lists`) is made.
   `test.use({ authenticatedUserHasOwnLists: false })` seeds an account
   without lists (plus the `observer-no-own-lists` cookie, the hint on which
   the server checks the lists itself, so the recording needs those reads):
   feed, post, discussion and search reads then send `hive.blog`, while
   community, subscription, `my` and `feed` reads keep the username
   (`observerDefault.spec.ts`). A spec that removes an entry from a list
   drops the answer, and the app then makes the check requests.

Opt in per spec with `test.use({ authenticatedUser: {} })`. Pass a
`Partial<User>` to override defaults (loginType, keyType, etc.).

### Mutation stubs

Client API calls — reads through the wasm-free read client
(`getReadChain()`), signing/broadcast through wax — post to
`http://localhost:8200` (pinned via
`REACT_APP_API_ENDPOINT` in `playwright.fixture.config.ts`). Read-only
calls flow through the fixture proxy and hit committed JSON. Mutation-class
calls are intercepted by `installBroadcastInterceptor(page)` before the
proxy and get canned responses:

| Method                                     | Canned result  |
| ------------------------------------------ | -------------- |
| `network_broadcast_api.broadcast_transaction` (+ condenser / _synchronous variants) | `null` |
| `database_api.verify_authority` / `condenser_api.verify_authority`                  | `{valid:true}` / `true` |

The signers no longer ask `verify_authority`; only hb-auth's safe storage
still may. Their key check (`smart-signer/lib/signer/verify-authority.ts`)
reads the signing account and the accounts its roles grant to, two levels
deep, and refuses a key the account does not accept before anything is sent:
a signature in a fixture spec must be made with a key the account read holds
(see "Login state" and "sign with a wallet extension stub").
`signingKeyCheck.spec.ts` checks the refusal.

The interceptor's `calls[]` array captures broadcast payloads so tests
can assert on the produced transaction (the test plan's TX-04).

### Fixture proxy modes

Controlled by `FIXTURE_MODE`:

- `record` — proxy forwards to `api.hive.blog` and writes each unique
  `(method, params)` pair to `mock/fixtures/<testName>/NNNN-<method>.json`
  + an `_index.json`. Requires network.
- `replay` (default) — proxy serves from disk. No network. Deterministic.

Fixture dir is selected per worker via `test.use({ fixtureTestName })`.
It is **worker-scoped**: you cannot change it per `test.describe` inside
a single file. One fixture dir → one spec file.

---

## Quick start — write a new fixture test

### 1. Pick a `fixtureTestName`

Short, descriptive. No path separators. The proxy will write to
`playwright/tests/mock/fixtures/<name>/`.

### 2. Scaffold the spec

```ts
import { test, expect } from '../support/fixture-proxy-test';
import { installBroadcastInterceptor } from '../support/fixture-auth/broadcast-interceptor';
import { HomePage } from '../support/pages/homePage';
import { gotoTrendingLoggedIn } from '../support/postVotingContext';

test.use({
  fixtureTestName: 'myNewScenario',
  authenticatedUser: {} // omit for anonymous tests
});

test('does the thing', async ({ page }) => {
  const broadcast = await installBroadcastInterceptor(page);

  // Goto + wait for App Router hydration to settle on logged-in state.
  // (See "Wait for hydration" gotcha below for why this is non-optional
  // on logged-in pages.)
  await gotoTrendingLoggedIn(page);

  // Prefer POM locators over raw `page.getByTestId(...)` — the project
  // convention is that all UI access goes through a Page Object Model.
  await new HomePage(page).getFirstPostUpvoteButton.click();

  // ... assertions ...
});
```

A test ID in a title (`CMT-09:` or `CMT-09 —`) must be unique within the app: `scripts/check-playwright-test-ids.js`, in the static checks, fails on a duplicate. When a parallel landing takes your number first, renumber yours to the next free one in its prefix.

For voting specs, prefer `postVotingContext.ts`:

- `VOTER`, `FIRST_POST_AUTHOR`, `FIRST_POST_PERMLINK` — seeded user &
  first-post identity in the committed fixtures.
- `FULL_UPVOTE` / `FULL_DOWNVOTE` / `REMOVE_VOTE` — named weights
  (avoid `10000` / `-10000` / `0` magic numbers).
- `SLIDER_TARGET_PERCENT` / `SLIDER_DRAG_TOLERANCE` /
  `BASIS_POINTS_PER_PERCENT` / `SLIDER_MIN` / `SLIDER_MAX` — slider
  test tuning.
- `gotoTrendingLoggedIn(page)` — see above.
- `expectFirstPostUpvotedState(page)` /
  `expectFirstPostDownvotedState(page)` — use in "undo" specs before
  clicking, to wait for the filled vote icon (`bg-destructive-icon` /
  `bg-gray-600`) to appear. See "list_votes race" gotcha below.

### 3. Record fixtures

```bash
# Per-spec record (the only safe form — see warning below):
cd apps/blog && FIXTURE_MODE=record pnpm exec \
  playwright test --config=playwright.fixture.config.ts myNewScenario
node apps/blog/playwright/tests/support/fixture-auth/trim-fixtures.mjs \
  apps/blog/playwright/tests/mock/fixtures/myNewScenario
```

Writes `mock/fixtures/myNewScenario/` with whatever RPCs the test hit,
then trims `active_votes` arrays so the fixture stays small.

> ⚠️ **Do not use `pnpm --filter @hive/blog test:fixture:record -- myNewScenario`**
> for per-spec recording. The script chain ends with `&& pnpm run test:fixture:trim`,
> and pnpm appends `--` args to the LAST command in the chain — so the
> filter goes to `trim-fixtures`, never to `playwright`, and the recorder
> re-records EVERY spec in the suite, wiping all committed fixture dirs.
> Run the chained form ONLY when you genuinely want to re-record everything.

### 4. Replay

```bash
pnpm --filter @hive/blog test:fixture -- myNewScenario
```

Runs offline. Commit `spec.ts` + `mock/fixtures/myNewScenario/` together.
(Replay is safe with the script wrapper because `test:fixture` has no
trailing trim command — the `--` arg lands on `playwright test` as
intended.)

The run fails at global teardown if the spec made an API call with no
recording (see "Replay MISS baseline" below). Record the missing call, or
accept it into the baseline.

---

## Replay MISS baseline

When the replay proxy has no recording for a request it logs
`[fixture-proxy:replay] MISS — no fixture for …` and answers with a
JSON-RPC error, so the UI renders an error state while the test may
still pass. To stop new unrecorded calls from slipping in:

- `fixture-proxy-test.ts`'s auto `missLog` fixture drains the proxy's
  misses after every test and appends them, keyed by
  `(spec file, method, request hash)`, to
  `test-results/fixture/misses.d/` (repo root). Misses from **failed**
  attempts are dropped — the failure already fails or retries the run.
- `fixture-misses/global-teardown.ts` merges them into
  `test-results/fixture/misses.json` and compares against
  `known-misses.json` **for the specs that ran** (a narrowed run is
  judged against its own slice). A miss absent from the baseline fails
  the run with one error listing spec, method and hash. Baseline entries
  that no longer happen are printed as a warning so the file can shrink.
- Record mode skips the check.

The `hash` is the proxy's normalized request hash (same as a fixture's
`requestHash`), so a changed param is a new miss even when the method
is already listed.

A few calls carry params that are random per run — e.g.
`postCreateSameTitle.spec.ts` reads back a post whose permlink gets a
random noise prefix — so no hash is stable. For those, set the entry's
`hash` to `"*"`: it accepts any params for that spec + method, and
baseline updates keep it as is. Use `*` only for truly random params.

A miss that happens in some runs only (it depends on request timing)
would be reported as gone by the runs that do not hit it, and a baseline
update from such a run would drop it, so the next run that hits it
fails. Give such an entry an `intermittent` field saying why the call is
made only sometimes: baseline updates keep it, and a run that does not
hit it does not list it as gone. Before removing an entry the teardown
lists as gone, check that its call can no longer be made: a gone entry
never fails the run, a missing one does.

Regenerate the baseline after a green replay run (a failed attempt
drops its misses, so updating from a red run can remove real entries):

```bash
# whole suite, or narrow it — only the specs that ran are rewritten
cd apps/blog && FIXTURE_MISS_BASELINE=update pnpm exec \
  playwright test --config=playwright.fixture.config.ts [specs...]
```

Commit the `known-misses.json` diff and say in the MR why each added
entry is acceptable. Prefer recording the call instead.

---

## Recipe: observe a pending state (hold a replayed response)

`fixtureProxy.holdResponses(filter)` makes the replay proxy hold every
JSON-RPC response whose `{ method, params }` matches `filter` until the
returned `release()` runs. It holds server-side (SSR/RSC) calls too, which
`page.route` cannot reach. Always release in a `finally`. No-op in record mode.

```ts
test('...', async ({ page, fixtureProxy }) => {
  const release = fixtureProxy.holdResponses(
    ({ method, params }) => method === 'bridge.get_ranked_posts' && params.sort === 'hot'
  );
  try {
    // trigger the navigation, assert the loading state
  } finally {
    release();
  }
});
```

Used by `feedNavigation.spec.ts` (feed skeleton during Trending → Hot), and by
`liteSlowNode.spec.ts`, which holds every `lite.*` call to play a lite node
stalled past the lite read budget (only recorded calls are held: an unrecorded
`lite.*` call is answered "Api not found lite" at once).

---

## Recipe: simulate an API node blip (drop a replayed call)

`fixtureProxy.failRequests(filter, times?)` makes the replay proxy destroy the
connection of the next `times` JSON-RPC calls matching `filter` (default: all of
them) without answering. The app sees what a real node blip produces — wax's
`WaxUnknownRequestError` ("fetch failed"), a transport error that the server
retries / fails over and, when it persists, answers with a 503. Like
`holdResponses` it reaches SSR calls. Always `restore()` in a `finally`. No-op in
record mode.

```ts
const restore = fixtureProxy.failRequests(({ method }) => method === 'bridge.get_ranked_posts', 1);
try {
  // the server's first feed fetch fails; its retry is served normally
} finally {
  restore();
}
```

Used by `ssrSeoGuard.spec.ts` (`SEO-0x-RETRY` / `SEO-0x-503`) and
`ssrErrorFallback.spec.ts` (SAFE-08). Note: a *recorded* 5xx response (an overlay
with `responseStatus: 503`) is a different case — wax still surfaces it as a
transport error, so the server retries it too.

---

## Recipe: count the calls that reach the proxy

`fixtureProxy.countRequests(filter)` tallies the JSON-RPC calls matching
`filter` from now on (including ones `failRequests` drops); `count()` reads it,
`stop()` ends it. To count only the server's calls, load pages with
`context.request` instead of a `page`: the browser's own calls reach the same
proxy. Always 0 in record mode.

```ts
const calls = fixtureProxy.countRequests(({ method }) => method === 'bridge.get_ranked_posts');
try {
  await context.request.get('/trending');
  expect(calls.count()).toBe(1);
} finally {
  calls.stop();
}
```

Used by `feedCache.spec.ts`.

---

## Recipe: assert a produced vote broadcast (TX-04)

```ts
import {
  installBroadcastInterceptor,
  expectVoteOperation
} from '../support/fixture-auth/broadcast-interceptor';
import {
  VOTER,
  FIRST_POST_AUTHOR,
  FIRST_POST_PERMLINK,
  FULL_UPVOTE
} from '../support/postVotingContext';

const broadcast = await installBroadcastInterceptor(page);
// ... do the click ...
await broadcast.waitForCount(1);

expectVoteOperation(broadcast.calls[0], {
  voter: VOTER,
  author: FIRST_POST_AUTHOR,
  permlink: FIRST_POST_PERMLINK,
  weight: FULL_UPVOTE // or FULL_DOWNVOTE, REMOVE_VOTE
});
```

`expectVoteOperation` walks `params.trx.operations[0]` and asserts
`type === 'vote_operation'` plus the supplied fields. For other
operation types (`custom_json`, `comment`, etc.), inspect `broadcast.calls[i].params` directly and assert its shape.

---

## Recipe: assert a "mark all notifications as read" broadcast (§14)

`transactionService.markAllNotificationAsRead(date, { observe: true })` emits
ONE `custom_json_operation` with `id: "notify"` and a JSON tuple
`["setLastRead", { date }]`. The `date` is `new Date().toISOString()` minus the
trailing `.SSSZ`, so it can't be pinned — `expectNotifyCustomJson` asserts the
`YYYY-MM-DDTHH:mm:ss` wire format instead.

```ts
import {
  installBroadcastInterceptor,
  expectNotifyCustomJson
} from '../support/fixture-auth/broadcast-interceptor';

// observe:true → confirmInBlock is MANDATORY (same as §9 social ops).
const broadcast = await installBroadcastInterceptor(page, undefined, {
  confirmInBlock: true
});
await page.getByRole('button', { name: 'Mark all as read' }).click();
await broadcast.waitForCount(1);
expectNotifyCustomJson(broadcast.calls[0], { required_auth: 'gtg' });
```

The "Mark all as read" control only renders for the account owner with
`unread !== 0` (`notification-content.tsx`). The `notifications` spec logs in
AS the profile owner (`authenticatedUser: { username: 'gtg' }`) and views
`/@gtg/notifications`; the committed `bridge.unread_notifications` fixture
freezes `unread: 3`, so the button is always present at replay time regardless
of gtg's live read state. There is no per-notification "mark as read" control
in the app — only "mark all".

## Recipe: assert a follow / mute / blacklist broadcast (§9)

All social-graph operations (follow, unfollow, mute, unmute, blacklist,
follow-blacklist, follow-muted-list, the four reset variants, plus the
per-row remove operations) flow through wax's `FollowOperation` and
emit ONE `custom_json_operation` with `id: "follow"` and a JSON tuple
of shape `["follow", { follower, following, what }]`.

Use `expectFollowCustomJson` to assert the payload:

```ts
import {
  installBroadcastInterceptor,
  expectFollowCustomJson
} from '../support/fixture-auth/broadcast-interceptor';
import {
  FOLLOWER,
  FOLLOW_TARGET_USER,
  WHAT_FOLLOW,            // ['blog']      | follow
  WHAT_UNFOLLOW,          // [''] (UNFOLLOW action)
  WHAT_MUTE,              // ['ignore']
  WHAT_UNMUTE,            // ['']  unmute aliases to unfollow in wax
  WHAT_BLACKLIST,         // ['blacklist']
  WHAT_UNBLACKLIST,       // ['unblacklist']
  WHAT_FOLLOW_BLACKLIST,  // ['follow_blacklist']
  WHAT_FOLLOW_MUTED,      // ['follow_muted']
  WHAT_RESET_MUTED_LIST,  // ['reset_muted_list']  ← what resetBlogList() emits
  WHAT_RESET_BLACKLIST,   // ['reset_blacklist']
  followingFromOtherBlogs,// (target) => ['', target]
  RESET_FOLLOWING_TARGET, // 'all'
  gotoProfileLoggedIn,
  gotoOwnList
} from '../support/followMuteContext';

// confirmInBlock IS MANDATORY here: every §9 mutation uses
// transactionService.X({ observe: true }), so WorkerBee needs the
// captured trx delivered in a synthetic block before the React Query
// onSuccess fires the toast and invalidates the cache.
const broadcast = await installBroadcastInterceptor(page, undefined, {
  confirmInBlock: true
});
await gotoProfileLoggedIn(page);                       // /@hiveio
await page.getByTestId('profile-follow-button').click();
await broadcast.waitForCount(1);

expectFollowCustomJson(broadcast.calls[0], {
  follower: FOLLOWER,
  following: FOLLOW_TARGET_USER,    // single string for follow/unfollow/unmute
  what: WHAT_FOLLOW
});
```

### `following` shape depends on the wax invocation

`followBodyBuilder` outputs `following: blog` (single string) when
called with no rest args and `following: [blog, ...otherBlogs]` (array)
when there are rest args. The `transactionService` wrappers determine
which shape applies:

| Wrapper                                  | wax call                       | `following`    |
|------------------------------------------|--------------------------------|----------------|
| `follow(name)` / `unfollow(name)`        | `(self, name)`                 | `'name'`       |
| `unmute(blog)` / `unblacklistBlog(blog)` | `(self, blog)`                 | `'blog'`       |
| `unfollowBlacklistBlog(blog)`            | `(self, blog)`                 | `'blog'`       |
| `unfollowMutedBlog(blog)`                | `(self, blog)`                 | `'blog'`       |
| `mute(otherBlogs, '')`                   | `(self, '', ...otherBlogs)`    | `['', 'name']` |
| `blacklistBlog(otherBlogs, '')`          | `(self, '', ...otherBlogs)`    | `['', 'name']` |
| `followBlacklistBlog(otherBlogs, '')`    | `(self, '', ...otherBlogs)`    | `['', 'name']` |
| `followMutedBlog(otherBlogs, '')`        | `(self, '', ...otherBlogs)`    | `['', 'name']` |
| `resetBlogList()`                        | `(MUTE_BLOG, self, 'all')`     | `'all'`        |
| `resetBlacklistBlog()`                   | `(self, 'all')`                | `'all'`        |
| `resetFollowBlacklistBlog()`             | `(self, 'all')`                | `'all'`        |
| `resetFollowMutedBlog()`                 | `(self, 'all')`                | `'all'`        |

`followingFromOtherBlogs(target)` builds the `['', target]` shape so
specs read symbolically; `RESET_FOLLOWING_TARGET` exposes `'all'`.

`what` is ALWAYS a 1-element array — wax wraps the action string in
`[what]` unconditionally. `unmute` and `unfollow` both produce
`what: ['']` (empty UNFOLLOW action), not `what: []`.

### Pre-state via the social variant generator

"Undo" tests (FOL-02 unfollow, MUTE-02 unmute, BL-02 remove, FBL-02,
FML-02, the 4 reset tests) need fixtures recorded against state where
the seeded user is already in the relation. The chain doesn't move in
fixture mode, so we generate overlays instead of recording real
pre-state.

1. Record the base scenarios in record mode.
2. Add an entry to `VARIANTS` in
   `support/fixture-auth/generate-social-variants.mjs` describing the
   patch (`addFollowing` + `profileContext` for profile-button overlays,
   `populateFollowList` for `/lists/*` page overlays).
3. Run the generator:
   `node playwright/tests/support/fixture-auth/generate-social-variants.mjs`
4. Point the spec at the variant:
   `test.use({ fixtureTestName: 'socialFollow_followed' })`.

The generator throws if any declared op matches zero base files —
catches recordings that lost an expected RPC (e.g. a method rename or
positional vs. object param change) before they produce a silent
empty overlay.

### Post-state: the chain "indexes" a follow

The follow mutation invalidates `followingData` right after the
broadcast, and the replay refetch serves the pre-follow recording, so
a following list read after the follow drops the new account again.
To read the post-follow state in the same test, install
`installFollowIndexSwap(page, broadcast, { follower, following })`
(`support/fixture-auth/follow-index-swap.ts`) AFTER
`installBroadcastInterceptor`: once the matching follow broadcast is
captured, the browser's `condenser_api.get_following(follower, …,
'blog', …)` responses get `following` merged in. SSR reads are not
patched (a page route can't reach them) and keep the recording.
Used by `socialFollowOwnProfile.spec.ts` (FOL-04).

---

## Recipe: two tabs of one browser

Open both pages from the `context` fixture (`context.newPage()` twice): they
share localStorage, cookies and BroadcastChannel, as two tabs do, and both get
the seeded login. Routes are per page, so install the broadcast interceptor on
the acting page and any "indexed" read override on the observing page.
`socialTabSync.spec.ts` checks that a mute in one tab reaches the other's
`/lists/muted` (the `denser-social` channel) and that a logout reaches the
other's header (the `storage` event on `user`). The observing page's refetch
serves the recording, so the spec answers its `bridge.get_follow_list` with
the muted account once page A's broadcast is captured.
`accountSwitchSafety.spec.ts` (ACCOUNT-SWITCH-09) checks that an account switch
reaches the other tab's header (the `denser-accounts` channel). Open the second
tab before the switch: the seeder's init script rewrites `localStorage['user']`
on every navigation.

---

## Recipe: sign in a client-only account through the login dialog

The fixture app signs in without the backend (`LOGIN_AUTHENTICATE_ON_BACKEND`
unset), so a WIF sign-in replays: "Other sign in options" → username → "Sign in
with WIF (Legacy)" → `FIXTURE_POSTING_WIF` in the key dialog. Install
`installBroadcastInterceptor(page)` first, and give the key a role of the account
(below): the key check refuses a key the account does not hold. The first sign-in
loads wax and the hb-auth worker, so wait for its effect with a longer timeout.
`accountSwitchLogout.spec.ts` adds an account this way while a server-held one
is seeded. `sharedPostingActiveKey.spec.ts` repeats that sign-in on the same
recording and answers the browser's recorded `find_accounts` for the account
with a patched copy (`route.fetch()`, then `route.fulfill({ response, json })`)
whose posting and active authorities list the key's public key.
A safe-storage sign-in registers the key through hb-auth, which also asks
`account_by_key_api.get_key_references` for the key and `find_accounts` without
`delayed_votes_active`. `safeStorageLoginKeyRole.spec.ts` (BLOG-SAFE-STORAGE-LOGIN-02)
answers the first with the account and sends the second as the recorded read, then
reopens the dialog on the stored account to reach its "Add new key" form.
The forms check a key as its field (or the account field) loses focus, and look its holders up
whenever it is none of the account's own: `answerNoKeyHolders` (`support/safeStorageContext.ts`)
answers that nobody holds it, which the check refuses as safe storage would.
`safeStorageKeyboardChecks.spec.ts` types into the fields key by key and leaves them with Tab, as
testers do, rather than `fill()` + `blur()`.
A key the check refuses as held by nobody, and text in a key field that is not a private key, also
read the account's owner history (`database_api.find_owner_histories`): a recording without it is
answered with an empty history (no miss), so the refusal shows alone. `signInOwnerChange.spec.ts`
answers it, `database_api.get_config` and the account's recovery account with `page.route`.
The WIF (Legacy) key dialog checks its key the same way (`wifKeyDialogKeyboard.spec.ts`), so a WIF
sign-in with `FIXTURE_POSTING_WIF`, which is none of the recorded account's keys, first gives it a
role with `giveKeyRole(page, () => 'posting')` (`accountSwitchLogout.spec.ts`); otherwise the
holder lookup is a replay miss.

---

## Recipe: sign with a wallet extension stub

A Keychain stub (`window.hive_keychain`) must answer `requestSignTx` with a real
signature of a key the account holds, or the signer's key check refuses it.
`exposeFixtureKeySigner(page)` (`support/fixtureKeySigner.ts`) adds a page function,
`window[SIGN_WITH_FIXTURE_KEY](tx)`, that signs the legacy transaction the stub is
handed with `FIXTURE_POSTING_WIF` in the test process (wax for the digest, the app's
`signDigestWithWif`). For the `authenticatedUser` the proxy already serves the key
as the account's; for another account answer its read with the key: `giveKeyRole`
(`loginExtension.spec.ts`, registered after the broadcast interceptor, which passes
reads on with `route.continue()`), or `withFixturePostingKey` on a recorded answer a
spec serves itself (`liteSignIn.spec.ts`). `loggedInVoteSigningStack.spec.ts` checks
the broadcast carries the stub's signature.

---

## Recipe: sign in with a stubbed Google account

The fixture app has no Google client ID, so its Google button is disabled. To
enable it, `loginGoogleWalletNotFound.spec.ts` appends
`window.__ENV.REACT_APP_GOOGLE_DRIVE_CLIENT_ID` to `__ENV.js` (the URL carries
a `?v=` query, so route `**/__ENV.js?*`). It also stubs `window.google` in an
init script, with a `requestCode` that answers at once and counts the consent
requests, and blanks the GSI script (`accounts.google.com`). It answers
`/api/google-drive/auth` with an access token and the Drive API
(`www.googleapis.com`) with `{ files: [] }`, i.e. no wallet. The build's CSP
leaves Google out, so the spec sets `bypassCSP: true`. None of it reaches the
Hive API, so the spec reuses the `accountSwitchLogout` recording. It is tagged
@basepath, and GOOGLE-WNF-03 checks the token exchange is POSTed under
FIXTURE_BASE_PATH (the route glob matches with or without it).
`googleDriveSessionEnded.spec.ts` (and the wallet's spec of that name) signs in
with Google Drive while the server session has ended: it seeds the `postVoting`
login with `loginType: google, authenticateOnBackend: true`, removes the
`blog_session` cookie, and stores `google_refresh_token.<user>`, so the vote's
token refresh reaches the app's own route and is refused. It answers the code
exchange itself (refused, or 200 for a Drive without the wallet) and lists the
Google Drive and `/api/auth/*` requests the page made.
`postCreateImageGoogleDrive.spec.ts` reads a real wallet from the stubbed Drive: it
encrypts the file in the test process as Hive Bridge does (wax derives the key from
the password with `getPrivateKeyFromPassword('dummyaccount', 'posting', …)`, the app's
`withEphemeralWallet` encrypts the V3 JSON to that key's public key) and serves it as
`files/<id>?alt=media` (`text/plain`) after a `files?q=` listing naming that id. Its
idle-time check sets the user's session time choice (`safe-storage-session-time`) and
`page.clock.fastForward`s past it. A refresh token the session's own code exchange got
is played by adding `googleDriveTokens` to the sealed session cookie
(`googleDriveTokensAfterExchange`): the fixture build has no Google client, so the
refresh route then answers 500 rather than 200. The checks that need a refreshed access
token, or a sign-out while it is awaited, route `**/api/google-drive/refresh` themselves.
The GSI script loads on demand (`lib/google-identity-script.ts`): when the form
shows its Google option, or when the signer needs it. An init-script
`window.google` makes the loader skip the request. `loginPageGoogleScript.spec.ts`
leaves `window.google` unset and answers `accounts.google.com` with a stub that
defines it. Counting those requests checks that /login asks for the script
only after "Other sign in options" opens.

---

## Recipe: a platform passkey (WebAuthn) with a virtual authenticator

The safe-storage biometric unlock asks `navigator.credentials` for a platform passkey with the PRF
extension. `safeStoragePasskeyUnlock.spec.ts` adds Chromium's virtual authenticator over CDP
(`WebAuthn.addVirtualAuthenticator`: `ctap2`, `internal`, `hasPrf`, `isUserVerified`,
`automaticPresenceSimulation`), so creation and unlock answer without a touch, and counts the
passkeys with `WebAuthn.getCredentials`. `WebAuthn.setUserVerified` false makes a creation fail
with NotAllowedError, as Cancel in the browser's prompt does; `WebAuthn.clearCredentials` plays a
passkey deleted from the password manager. The passkey records themselves are in the page's
`/passkeys_v3` IndexedDB (store `credentials`, keyed by username): the spec edits one in
`page.evaluate` to play a record that no longer decrypts or one hb-auth wrote (no `transports`).
Add the authenticator before the ceremony; it lives as long as the page's CDP session.
`spyOnPasskeyRequests` wraps `navigator.credentials.get` to record how many credentials each request
names and to answer NotAllowedError on demand (a user's Cancel, which the virtual authenticator cannot
play); `pickAnotherAccountsPasskey` answers with a credential of another user handle;
`failNextPasskeyCreation` fails one `create()` with UnknownError, a failure that is not a cancel.
None survives a navigation, so set them after the last `goto`. Don't `page.reload()` in these specs:
the fixture signs its default user in again on load, so the page is no longer ACCOUNT's session.

---

## Recipe: sign-in method settings

Each sign-in method has a setting (`REACT_APP_SAFE_STORAGE_ENABLED`, `_KEYCHAIN_`, `_PEAKVAULT_`,
`_METAMASK_`, `_WIF_`, `_GOOGLE_DRIVE_`, read by `isLoginTypeOffered` in
`packages/smart-signer/lib/auth/known-login-type.ts`). Peak Vault is off unless set, so
`playwright.fixture.config.ts` (and the wallet's) sets `REACT_APP_PEAKVAULT_ENABLED=yes` for the
specs that sign in or sign with its stub. A spec of another deployment's values sets them in the
`__ENV.js` the browser reads, as `signInMethodSettings.spec.ts` does: the dialog and the stored
session are read in the browser.

---

## Recipe: the HiveAuth sign-in with a stubbed HAS relay

HiveAuth is on by default (`REACT_APP_HIVEAUTH_ENABLED`), so the fixture build offers it and its
CSP admits the default relay `wss://hive-auth.arcange.eu`. `loginHiveAuth.spec.ts` stands in for
the relay with `page.routeWebSocket` (no server connection, so the socket counts as open at once):
it sends `connected`, then answers each `auth_req` with `auth_wait` and an expiry, which is all the
dialog needs to show the QR code and the `has://` link; an expiry a few seconds out plays a request
no wallet app answers. A wallet app's approval is not played: its `auth_ack` is encrypted with the
key the page puts in the link, and the server checks the signed challenge against the account.
The request and answer mapping is unit-tested (`packages/smart-signer/lib/hiveauth/channel.test.ts`).
None of it reaches the Hive API, so the spec reuses the `accountSwitchLogout` recording.

---

## Recipe: the chat widget of a chat provider

The chat provider and its URLs are client settings, so `chatWidget.spec.ts`
appends `REACT_APP_CHAT_PROVIDER` and the Matrix or Rocket.Chat URLs to
`__ENV.js` (`configureChat` in `support/chatSettings.ts`), as the Google recipe
above does, and sets `bypassCSP: true`: the fixture build's CSP frames neither
chat origin. Matrix's drawer shows denser's native client unless
`MATRIX_CHAT_CLIENT=element`, which `chatWidget.spec.ts` sets for Element.
`chatNative.spec.ts` covers the native client: `support/matrixHomeserverStub.ts`
answers the homeserver's client API with `page.route` (login, a first sync of
`#general` and `#lobby`, long polls answering what a test queues within
500 ms, `/messages`, sends, read receipts, logout) and records every request. It answers every chat origin
with `page.route`. For Matrix, Element's origin serves the real session page
from `stack/matrix/chat-origin/` (the whole checkout is mounted on the dev
stack too) and a `config.json`; the homeserver's SSO redirect answers with a
page that sends the frame on to `Element/?loginToken=…`. A fulfilled 302 does
not navigate an iframe (it ends at `chrome-error://`). A
`context.addInitScript` limited to the session page's URL plays the session
Element holds (`mx_user_id`), and `frame.evaluate` reads the chat origin's
`localStorage` afterwards: the frame's storage is partitioned under
`localhost`, so a separate page on the chat origin would not see it.
denser's theme follows the system's (`defaultTheme="system"`), so
`page.emulateMedia({ colorScheme })` sets it, before the page loads or while
the drawer is open, and the widget's session URL follows with `theme=`.
The widget warms Element up in the closed drawer (`MATRIX_CHAT_PRELOAD`,
default `idle`: a few seconds after load, or on hovering, focusing or pressing
the chat button), so `#chat-iframe` can exist before any click. A check that it
has *not* loaded waits past the idle warm-up's latest start
(`PAST_IDLE_WARM_UP_MS`); keep that in step with `WARM_UP_DELAY_MS` in
`matrix-chat-widget.tsx` and the idle timeout of `useIdleAfterLoad`.

---

## Recipe: the For You feed (haf_fyp)

The main server sets `REACT_APP_FYP_API_URL` to `FIXTURE_FYP_API_URL`
(`support/fypApiStub.ts`), an origin no network answers; only the browser reads
the feed, so `serveFypFeed(page, pages)` answers it with `page.route`, built
from recorded `bridge.get_ranked_posts` posts (`recordedRankedPosts` +
`asFypPage`), or fails it with a status. The feed takes no observer, so the app
reads the reader's mute and blacklist lists itself (`bridge.get_follow_list`
for `muted`, `blacklisted`, `follow_muted`, `follow_blacklist`, then the
followed lists); `serveFollowLists(page, lists)` answers those browser reads.
`forYouFeed.spec.ts` (signed in, `loggedInHomeFeeds`) and
`forYouFeedSignedOut.spec.ts` (`homeMainPage`) use them; FYP-05 checks the
setting unset on the `:3001` server. Both servers serve the `__ENV.js` the main
server writes, so FYP-05 also unsets it in the browser
(`unsetFypApiUrlInBrowser`).

---

## Recipe: the user should see a "previously voted" post

SSR fetches post data server-side, so `page.route` cannot override
`bridge.get_ranked_posts` or `database_api.list_votes` for the initial
render. Instead, produce a **separate fixture dir** with pre-patched
responses:

1. Record a base scenario (e.g. `postVoting/`).
2. Extend `generate-voted-variants.mjs` — add an entry to the `VARIANTS`
   array describing what to patch.
3. Run the generator: `node generate-voted-variants.mjs`. It writes
   **only the patched files** to the variant dir (overlay approach —
   see "Overlay fixture dirs" below).
4. Point the spec at the variant:
   `test.use({ fixtureTestName: 'postVoting_upvoted' })`.

Existing flags the generator supports:

- `priorVote: { votePercent, rshares }` — injects the seeded user into
  the first post's `active_votes` and rewrites the `list_votes`
  response so the UI renders the "already voted" branch.
- `highHP: true` — bumps the seeded user's `vesting_shares.amount` to
  50M VESTS, flipping `enable_slider` true on vote components.
- `noVotes: true` — empties the first post's `active_votes` and sets its
  `stats.total_votes` to 0 (a feed card without votes), with a far-future
  `payout_at` so the optimistic count of a new vote applies.

Combine flags as needed (e.g. `highHP` + `priorVote` → slider path on
an already-voted post).

Before the first click in an "undo" spec, call
`expectFirstPostUpvotedState(page)` or `expectFirstPostDownvotedState(page)`
from `postVotingContext` — otherwise you race `list_votes` and the
direct-click branch submits a fresh vote instead of opening
VoteRemovalDialog. See the "list_votes race" gotcha below.

---

## Recipe: test the slider popover

Use the existing `VotingSlider` POM and a high-HP fixture variant. The
drag snaps to integers within ±1–2 of the target, so read the achieved
percent and feed it into TX-04:

```ts
import { HomePage } from '../support/pages/homePage';
import { VotingSlider } from '../support/pages/votingSlider';
import {
  VOTER,
  FIRST_POST_AUTHOR,
  FIRST_POST_PERMLINK,
  SLIDER_MIN,
  SLIDER_MAX,
  SLIDER_TARGET_PERCENT,
  SLIDER_DRAG_TOLERANCE,
  BASIS_POINTS_PER_PERCENT
} from '../support/postVotingContext';

await new HomePage(page).getFirstPostUpvoteButton.click();
const slider = new VotingSlider(page);
await expect(slider.upvoteSliderModal).toBeVisible();

await slider.moveCustomSlider(
  slider.upvoteSliderTrack,
  slider.upvoteSliderThumb,
  SLIDER_TARGET_PERCENT,
  SLIDER_MIN,
  SLIDER_MAX
);

const displayed = await slider.upvoteSliderPercentageValue.textContent();
const percent = parseInt((displayed ?? '0').replace('%', '').trim(), 10);
// For downvote, label is hardcoded `-{sliderDownvote}%` — use Math.abs().

await page.getByTestId('upvote-button-slider').click();
await broadcast.waitForCount(1);
expectVoteOperation(broadcast.calls[0], {
  voter: VOTER,
  author: FIRST_POST_AUTHOR,
  permlink: FIRST_POST_PERMLINK,
  weight: percent * BASIS_POINTS_PER_PERCENT
});
```

---

## Recipe: check a route in the pseudo-locale and in Polish (i18n layout)

`i18nLayout*.spec.ts` belong to the `i18n-layout` project, which exists only with
`DENSER_I18N_CHECKS=1` and runs as an advisory pass after the suite
(`.aidev/i18n-checks.sh`); `chromium-fixture` ignores them. A new route: in the spec
of a recording that serves it (one recording per file, as always), per locale of
`I18N_CHECK_LOCALES`, `setUiLocale(context, locale, baseURL)`, open the page and
wait for its content, then

```ts
const issues = await checkI18nLayout(page, { locale, userContent: BLOG_USER_CONTENT, names: BLOG_NAMES });
expectNoI18nIssues(issues, locale, BLOG_KNOWN_I18N_ISSUES);
```

(`root: '[role="dialog"]'` checks an open dialog only). A whole page needs no code of its own:
add it to the `testI18nRoutes([...])` of the spec of its recording (`support/i18nLayout.ts`:
path, a selector shown once its data is in, `loggedIn` for an `authenticatedUser` spec). The
specs cover every route of `app/` (one sort of each feed family) but `/privacy.html` (an English
legal page), `/for-you` (served by a page-routed stub, `forYouFeed.spec.ts`),
`/service-unavailable` and the lite accounts' pages (`/@did:lite:…`, `/@x/devices`). Text a
third-party package renders and takes no translations for goes into the route's `thirdParty`
with the issue that asks the package for them: that, `BLOG_USER_CONTENT` and the English
markdown of `/faq.html`, `/tos.html` and `/welcome` (`#articleBody`) are the check's allow-list.
The check
(`playwright/support/i18n-layout.ts`) resizes the page to the three viewports
itself. User content it should not judge (titles, bodies, community names) goes
into `BLOG_USER_CONTENT` (`support/i18nLayout.ts`) as a test-id selector; an
account name inside a link to `/@<name>` is recognised by itself. A real finding
you do not fix goes into `BLOG_KNOWN_I18N_ISSUES` with the issue that will.
`pl-locale` runs `PL_RUN_TESTS` (`playwright.fixture.config.ts`) with
`NEXT_LOCALE=pl`: add a test there only when it finds everything by test id or role
without English names. Run either on the dev stack:
`DENSER_I18N_CHECKS=1 .aidev/dev-stack-spec.sh <spec> --project=i18n-layout`.

## Overlay fixture dirs

Variant dirs (e.g. `postVoting_upvoted/`) use an **overlay** pattern
to avoid duplicating files that are identical to the base. A variant
dir contains:

- `_index.json` with a `base` field naming the parent dir
- Only the fixture files that differ from the base

At replay time, `fixture-proxy.ts` loads the base dir first, then
overlays the variant's files — matching `method::paramsHash` keys are
replaced. This way `postVoting_highHP/` only stores 1 patched file
(+`_index.json`) instead of all 10.

```
mock/fixtures/
├── postVoting/                 ← base (full set of 10 fixtures)
├── postVoting_upvoted/         ← overlay: 0005, 0009 + _index.json
├── postVoting_downvoted/       ← overlay: 0005, 0009 + _index.json
├── postVoting_highHP/          ← overlay: 0003 + _index.json
├── postVoting_highHP_upvoted/  ← overlay: 0003, 0005, 0009 + _index.json
└── postVoting_highHP_downvoted/← overlay: 0003, 0005, 0009 + _index.json
```

### Additive overlays (shared-base bases)

Sometimes two recordings share most of their read-only RPCs but each
needs one unique entry — e.g. the four §9 list-page bases share
`find_accounts` / `get_profile` / `get_following` and differ only in a
single `bridge.get_follow_list` call whose `follow_type` is variant-
specific. Modelling them as standalone bases duplicates ~36 KB per dir
of byte-identical recordings.

The fix: pick one as the canonical base (e.g. `socialMutedListPage`),
make the others overlays containing only their unique file, and add
`additive: true` to their `_index.json`:

```json
{
  "testName": "socialBlacklistListPage",
  "base": "socialMutedListPage",
  "additive": true
}
```

`additive: true` tells `fixture-proxy.ts` that the overlay's keys are
intentionally NEW (not patches), so it skips the STALE OVERLAY warning
that would otherwise fire on every replay. The drift signal still
works for normal overlays — only this dir is exempt.

An additive overlay may also patch a base key in the same dir:
`profilePayoutComments` replaces `userProfileTabs`' empty @hiveio Payouts
response with a pending comment copied from `lighthouse/0010`, and adds that
comment's `get_post` / `get_discussion` / community reads, all built from the
same recording. Such a dir is replay-only (`test.skip(isRecordMode, …)`);
its `_index.json` `note` says where each file came from.

Same chain rule applies to additive overlays: a sibling can itself
have an overlay (e.g. `socialBlacklistListPage_populated` extends
`socialBlacklistListPage` extends `socialMutedListPage`), and the
proxy walks the full chain.

### `active_votes` trimming

`bridge.get_ranked_posts` responses arrive with `active_votes` arrays of
200–1000 voters per post. Tests only use the seeded user (`CI_TEST_USER`,
default `guest4test`) for the `checkVote` lookup and don't assert on
vote counts, so the arrays are trimmed to **5 entries + the seeded user
if present**.

Trimming runs **automatically** after every record via
`pnpm test:fixture:trim` (chained from `test:fixture:record` in
`package.json`). The script `support/fixture-auth/trim-fixtures.mjs`
walks `mock/fixtures/` recursively, is idempotent, and preserves
seeded-user entries injected by the variant generator. Run it manually
on a specific dir:

```bash
node apps/blog/playwright/tests/support/fixture-auth/trim-fixtures.mjs
node apps/blog/playwright/tests/support/fixture-auth/trim-fixtures.mjs path/to/dir
```

To trim a different array type, extend `processFile` in that script.

### Stale overlay detection

When a variant patches a `(method + paramsHash)` that no longer exists in
the base, the patch is a **no-op** — the overlay map just stores it under
its old key and base serves the real response. This is the one silent-failure
mode of the overlay approach: re-record the base without regenerating
variants and tests still pass, but they stop exercising the pre-state they
were meant to set up.

`fixture-proxy.ts` emits `STALE OVERLAY` warnings at replay start for every
orphan patch. If you see one, re-run the generator:

```bash
node apps/blog/playwright/tests/support/fixture-auth/generate-voted-variants.mjs
```

If your variant intentionally adds new keys (rather than patching
existing ones — see "Additive overlays" above), set `additive: true`
in its `_index.json` to suppress the warning.

---

## Gotchas

### The post page reads its post in the browser only after staleTime

The post query is seeded from the server's read, so loading a post page asks no
`bridge.get_post` from the browser. To change the browser's copy of the post,
`page.clock.install()` before the `goto`, wait for `networkidle`, install the
`page.route`, then `page.clock.fastForward` past the query's staleTime and
dispatch `visibilitychange` and `focus` on `window`: the post (`bridge.get_post_v2`
first, which the replay answers "unknown method", then `bridge.get_post`) is read
again. Answer it from a recording file rather than `route.fetch()`: on the dev
stack the browser's API host is not the fixture proxy. A check that something is
NOT rendered then needs a quiet period after the answer (`postOversizedBody.spec.ts`).

### `page.route` doesn't intercept SSR requests

`page.goto('/trending')` hits Next.js, which fetches post data from its
own process — those fetches bypass the browser. Only browser-initiated
requests (XHR/fetch from page scripts) flow through `page.route`. For
SSR-visible data, patch the fixture dir, not the test.

### Wait for hydration before interacting on logged-in pages

`useUserCore` resolves user to `defaultUser` while React hydrates the server
HTML (a `useSyncExternalStore` hydration flag). Post cards render their
anonymous (DialogLogin-wrapped) branch until then. Clicking mid-flight
opens a login dialog instead of the real handler. Use the shared helper:

```ts
import { gotoTrendingLoggedIn } from '../support/postVotingContext';
await gotoTrendingLoggedIn(page);
```

which does `goto` + `expectLoggedInHydrated(page)` (`support/loggedInHeader.ts`).
That waits for the header's `profile-avatar-button`, which renders only once
the client reads `user.isLoggedIn`. Never gate a logged-in page on
`login-btn` being hidden: `main-bar.tsx` renders a skeleton in its place until
hydration, so that check passes against the server HTML (COM-02-pl, #2013).
Every `goto*LoggedIn` helper goes through `expectLoggedInHydrated`; a new one
must too.

**The logged-in gate is NOT enough for the first click on a page.**
The header hydrating does not mean every subtree of the page has: a
streamed or suspended section can still be server markup without its
onClick handlers, and a click dispatched into that window
is silently lost (auto-actionability checks visibility/stability/hit-test,
not handler attachment). This bit twice: job 3144190 (`force: true`) and
job 3211459 (plain `click()` after the post route started holding the
response on the post lookup for real-404 statuses, which pushes script
delivery after `load`). For any "first click after goto", use a
click-until-effect helper — `openReplyEditor` in `commentingContext.ts`
retries the click until the editor is actually open. If you add a new
first-click flow, follow that pattern: retry the trigger until its
observable effect appears; never trust a single click fired within the
first seconds of page life.

**Don't `force: true` a first click on the post page either.** Own-comment
footer buttons (edit/delete) render only after `useUserClient` resolves the
user post-mount, and the comment cards keep shifting for a few hundred ms
while the other post-hydration queries land. A forced click skips the
stable-box and hit-target checks, so it lands on whatever moved under the
stale point: a click probe caught every failing CMT-03/04 first click (4/80
under CPU load) with the comment body's `<p>` as the event target, not Edit.
CMT-03/04/05 go through `openReplyEditor` / `openDeleteDialog` (unforced
click, retried until the editor or dialog is visible).

### Clicking a disabled control: scroll it in, wait for a settled box

Playwright's actions refuse a disabled element, so a check of what a click on
one does (CMT-09: a double-click on the disabled Post button selects no text)
dispatches `page.mouse` at its `boundingBox()`. That skips Playwright's own
scrolling and stability checks. In the production build the reply editor's
Post button starts below the 720px viewport, and the editor keeps growing for
a moment after it opens. A point taken too early lands off-screen or on
whatever moved there, and selects text the fix was meant to protect. Call
`scrollIntoViewIfNeeded()`, then poll `boundingBox()` until two reads agree
before dispatching. `next dev` lays the page out differently, so a dev-stack
pass doesn't prove the point is right; check with `fixture_e2e`.

### `list_votes` race on "undo" flows — wait for the filled icon

The logged-in header renders as soon as `user.isLoggedIn` is true, which does *not*
wait for `database_api.list_votes` to resolve. In the undo specs, if you
click before `list_votes` has come back, `userVote` is still undefined,
`vote_upvoted` / `vote_downvoted` is still false, and the component
renders the direct-click branch. Clicking submits a fresh vote instead
of opening `VoteRemovalDialog` — broadcast fires with the wrong weight
and the dialog-header assertion times out.

The tell-tale sign: `[interceptor] POST network_broadcast_api.broadcast_transaction`
appears in the log even though `vote-removal-dialog-header` never became
visible.

Fix — wait for the visual "already voted" state (icon class) before
clicking, using the helpers from `postVotingContext`:

```ts
import { expectFirstPostUpvotedState } from '../support/postVotingContext';
await gotoTrendingLoggedIn(page);
await expectFirstPostUpvotedState(page); // waits for bg-destructive-icon
await new HomePage(page).getFirstPostUpvoteButton.click();
```

Same pattern with `expectFirstPostDownvotedState` (waits for `bg-gray-600`)
before a downvote-undo click.

### Toast text matches twice — look it up in `toastRegion(page)`

For about a second after a toast opens, Radix copies its text into a
screen-reader-only `role="status"` span outside the toast region. A
page-wide `getByText('You have successfully upvoted.')` then matches both
the toast and the copy → strict-mode violation, depending on timing. Look
toast text up inside the region (`support/toasts.ts`), which keeps strict
mode's check that exactly one toast says it; don't reach for `.first()`:

```ts
import { toastRegion } from '../support/toasts';
await expect(
  toastRegion(page).getByText('Your vote has been removed.', { exact: true })
).toBeVisible();
```

### Downvote slider label has a leading minus

`votes-component.tsx` renders `{-sliderDownvote}%` (hardcoded `-`
prefix), while the underlying state is positive. `parseInt` returns a
negative number for the displayed text. Wrap with `Math.abs()` before
using the value.

### Fixtures are record-time-dependent

Recorded `bridge.get_ranked_posts` freezes whatever was trending at
record time. Specs pin the first post's author/permlink as module-level
constants (e.g. `FIRST_POST_AUTHOR`). If someone re-records, they must
update the constants in any spec that uses them.

### Screenshots: stub third-party embed frames, generate baselines in the image

The fixture proxy only replays Hive API calls; embed iframes (Twitter/X,
Instagram) still load from the internet in CI and resize themselves via
`postMessage`, so a screenshot that includes them changes height between
runs. `postEmbedTableLayout.spec.ts` `page.route`s those origins to a blank
page, which keeps each iframe at the stylesheet's fixed size. Baselines
(`<spec>.ts-snapshots/*-chromium-fixture-linux.png`) must be written with
`--update-snapshots` inside the pinned `aidev-tests` image (same Playwright
base image as CI's `blog-fixture-tests`), not on a dev machine.

### Detecting wax's wasm download: listen, don't route

`anonymousNoWasm*.spec.ts` and `loggedInNoWasm*.spec.ts` assert that
neither logged-out nor logged-in page loads request `wax.common.<hash>.wasm`
or load the signing stack; `loggedInVoteSigningStack.spec.ts` asserts the
first vote does (helpers in `support/signingStack.ts`). `page.route('**/*.wasm')`
never sees that fetch, so count it with a browser-context `request` listener —
`recordWasmRequests(page)` in `support/wasmRequests.ts`. The post spec runs
on `postDetail_popover`, an additive overlay adding the author popover
card's reads (copied from `notifications`).

### Recognising a locale bundle: by content, not by URL

`next dev` names a translation chunk after its file
(`apps_blog_locales_es_common_blog_json_…`); the production build hashes it.
`localeBundles.spec.ts` therefore reads every script response's body and picks
out the value of `global.no_rewards`, a key every `common_blog.json` has, to
tell which languages the browser downloaded.

### Image-host requests are not replayed: serve them with `page.route`

The fixture proxy only replays Hive API calls; `images.hive.blog` requests go
to the network. Specs that depend on images loading route the image host
themselves: `recordImageRequests` (`support/cardImagePreload.ts`) answers a
1x1 PNG, `serveImages` (`support/bodyImages.ts`) answers an SVG of a chosen
pixel size, can delay resized (`/p/…?width=`) or full-size URLs separately,
and records every requested URL. `postBodyImages.spec.ts` uses the delays to
observe the lightbox before the full-size image arrives and layout shifts
from late body images; `commentImages.spec.ts` serves a portrait image to check that a
posted comment's 400 px height cap keeps its proportions. `failAvatarRequests` (`support/avatarImages.ts`) answers user
avatars (`/u/<user>/avatar/…`) with a 404 and everything else with a 1x1 PNG,
for the `avatarFallback*.spec.ts` checks of the default-avatar fallback.

### The header's HiveSense probe leaves the proxy: the fixture stubs it

`getHiveSenseStatus` (site header, every page) fetches `<AI domain>/hivesense-api/sync-status`,
nothing else. The fixture config doesn't set `REACT_APP_AI_DOMAIN`,
so it goes to `https://api.hive.blog`, outside the proxy. The shared `test`
(`support/fixture-proxy-test.ts`) routes every `/hivesense-api/` call on that origin
to a `200 {}` (AI search off) in each test's context, so the default header is the
classic `Search...` input with or without network, and a spec asserting
"no console errors" needs no route of its own.
To serve another answer, `page.route` it in the spec: page routes take precedence
over the context's. `headerSearchMode.spec.ts` answers `sync-status` with the recorded 404
(`homeMainPage/0002`, classic `Search...`) or with `lighthouse/0017`
(a `sync-status` body, `AI Search...`), and checks it is the only hivesense request;
`postSuggestions.spec.ts` serves its recorded `similar` answers the same way, with
`sync-status` answered healthy: the signed-in post page shares the header's probe, and
with AI off it asks hivemind's `search-api.find_similar` (through the proxy) instead.
A recording without `search-api.find_similar` is answered "unknown method", as a hivemind
before it answers, which is no miss: the sidebar stays empty.

### Esc closes the topmost Radix layer, which may be a tooltip

Radix dismisses one layer per Esc, the most recently opened first. A tooltip that opens
while a dialog is open sits above it, so Esc closes the tooltip and the dialog stays.
The sign-in form's buttons open tooltips on focus. A Tab-trap check
(`expectFocusTrappedIn` in `support/uiPrimitives.ts`) that ends on one of them has to
close the dialog another way. Also, never render a dialog inside a `TooltipTrigger`.
React bubbles the dialog's focus and pointer events through the portal to the trigger,
which then opens its tooltip over the dialog. The post page's reblog dialog did this
until `UI-ALERT-01` caught it.
A *closed* tooltip still counts as a layer while Radix's `Presence` keeps it mounted
for an exit animation. A tooltip closed a frame after it opened, before its enter
animation started, lingers that way and swallows the next Esc (VOTE-KB-02's
intermittent failure). The vote arrows' tooltips (`features/votes/vote-tooltip-container.tsx`)
drop their animation once closed, so they unmount at once; VOTE-KB-03 presses
Shift+Tab, Tab, Esc back to back to catch a regression. The shared `TooltipContent`
still lingers, and RESP-A11Y-02 depends on it: focusing an off-screen link scrolls the
page, Radix closes the tooltip on that scroll, and only the lingering closed tooltip is
left to show.
`collectConsoleProblems` skips Chromium's `Failed to load resource` for hosts other than
localhost. Images and other off-origin resources can't load offline.

### Asserting Set-Cookie: a fresh request context per request

Pages set no cookie: an anonymous page is sent `public, s-maxage=…` for shared
caches (`anonymousPageCache.spec.ts`). The login challenge cookie
(`blog_login_challenge_server`, HttpOnly) comes from `GET /api/auth/challenge`
when signing starts, and is set only when the request lacks it; `session_uid`
is set by `/api/auth/login`. A Playwright request context (the `request`
fixture, or a page's) keeps and resends the cookies it was given, and a cookie
it sends can change the answer (a session or observer cookie makes a page
no-store). `staticAssetCookies.spec.ts`, `anonymousPageCache.spec.ts` and
`loginChallenge.spec.ts` make each request from its own
`playwright.request.newContext({ baseURL })`. The page's `Cache-Control` can only
be checked on the production build: `next dev` sends its own.

### A sign-in checked on the server cannot replay: answer `/api/auth/login`

A sign-in with `authenticateOnBackend: true` makes the server send
`database_api.verify_authority` for a transaction holding the random login
challenge: no recording answers it, and the login answers 401. A spec of such a
sign-in (`condenserLoginMigration.spec.ts`) answers `/api/auth/login` in the
browser with the `User` the server makes of the request body. A key imported
into safe storage on the way also needs `answerKeyReferences(page)`
(`support/safeStorageContext.ts`): hb-auth looks up the key's accounts.

### Dev-stack runs: stray feed misses can be the stack's, not the spec's

`.aidev/dev-stack-spec.sh` points the shared dev stack's proxy at the test's
proxy for the length of the run. A request the stack itself makes to the blog
in that window (no browser request involved) shows up as
`bridge.list_communities` / `bridge.get_ranked_posts` misses, more often the
longer a test runs. A spec that only misses those under the dev stack needs no
baseline entry; check it with the `full` slot's `fixture_e2e`.

### Recording through the dev stack

`.aidev/dev-stack-spec.sh` passes no `FIXTURE_MODE`, so it always replays. To record a spec
against another node from an AIDEV session (e.g. `liteProfile` from steem-16, whose `lite.*`
the fixture suite needs), run a copy of the script whose `in_stack env` line adds
`FIXTURE_MODE=record FIXTURE_UPSTREAM=<host>`: the stack's proxy relays the blog's server
calls to the worker's recording proxy too, so one run records both sides. Keep it to one
worker and a passing spec (see "A FAILING assertion during record wipes earlier fixtures").

### Editor completion: type only the trigger key by key

The markdown editor's `@` completion asks `lite.lookup_accounts` for the prefix typed before a
pause, and an aborted query asks nothing: how many prefixes reach the node depends on typing speed.
Put the rest of the text in with `fill()` and type only the mention (`@ki`) key by key, so the
recording and every replay ask the same single prefix (`liteNotifications.spec.ts`, LITE-NOTIF-04).

### Lite identities in specs: an account the node knows, written as stored

A guest's lite identity lives in localStorage (`lite-identity`, `{ value, expiresAt: null }`); a
spec writes it with `addInitScript` (`liteSocial.spec.ts`'s `holdLiteIdentity`). The spec cannot
create one: `@hiveio/lite-account` is ESM-only and Playwright's loader cannot import it, so the
key pair is a fixed throwaway one. On a node with the lite social app the browser reads the
identity's follows (`lite.get_following` with its DID), and the node refuses a DID it does not know
("Account did:lite:… does not exist"): name an existing lite account (on steem-16 e.g.
`crisp-koala-499`), or the read fails in record and replay alike.

### Popups: route them on the context, not the page

`page.route` does not reach a popup the page opens with `window.open`; `context.route` does. The lite
passkey specs (`liteIdentityPasskey*.spec.ts`) serve the passkey signer's `/sign/` page this way with a
stub speaking its popup protocol (`stubSigners` in `support/litePasskeyContext.ts`), and change the
deployment's signer list (`REACT_APP_PASSKEY_SIGNERS`) per test by appending to the served `__ENV.js`
(`configureSigners`). The stub derives a key per requested role (`SIGNER_KEYS`, overridable per behaviour)
and POSTs each request to its own origin's `/__signer-requests` before answering; `recordSignerRequests`
(called after `stubSigners`) collects them, as `liteGraduation.spec.ts` does to check what the signer was
asked to sign. An `addInitScript` runs again on every navigation and reload: a spec that needs a
different stored identity after a reload needs another test.

### The fixture build configures a passkey signer; the dev stack does not

`playwright.fixture.config.ts` sets `REACT_APP_PASSKEY_SIGNERS` to `https://signer.syncad.com`, so the
lite passkey UI shows in every fixture run unless a spec clears it (`configureSigners(page, [])`).
The dev stack's blog has none: specs that rely on the default signer (`liteIdentityPasskey*.spec.ts`
LITE-ID-04–07, 03, 09, 10) fail on `.aidev/dev-stack-spec.sh` and pass in `fixture_e2e`; check them
there. `liteIdentitySafeStorage.spec.ts` clears the list in a `beforeEach` and sets one where it needs
it, so it runs the same on both. It runs hb-auth's Beekeeper in the browser (no mock): its
`walletAliases` reads hb-auth's alias store (`/aliases_*` in IndexedDB), and `recoveredKeys` checks
relayed signatures with `@hiveio/lite-account` in a child `node` process, since Playwright's loader
cannot import the ESM-only package.

### An unrecorded `lite.*` read on a lite-aware recording outlives the spec

On a recording with `lite.get_info` (`litePost` and its overlays), the server
reads posts through `lite.*`. A `lite.*` read the recording lacks is answered
"Api not found lite", and the server then routes `lite` away from `:8200` for
later specs too. Keep such a spec to the reads its recording has; a spec that
releases a hold on `lite.*` (`liteSlowNode.spec.ts`) closes its page first, so
no prefetch starts a read after the release.

### `fixtureTestName` is worker-scoped

You cannot switch fixture dirs per `test.describe` in one file. Each
distinct fixture dir needs its own spec file. This is why the voting
suite has 9 spec files, not one.

### Client wax's endpoint comes from `__ENV.js`, not compile-time env

Client-side wax reads `siteConfig.endpoint = env('API_ENDPOINT')` via
`@beam-australia/react-env`, which writes `__ENV.js` at server
startup. `playwright.fixture.config.ts` sets `REACT_APP_API_ENDPOINT`
**and** `REACT_APP_ALLOWED_HIVE_API_NODES` (needed for CSP's
`connect-src`) in `webServer.env` so both values land in `__ENV.js`.

The `webServer.command` (`playwright/support/standalone-server.ts`) has it
written into the served build's own `public/` before starting node. Otherwise
the client would load a stale copy baked into the build. `apps/blog/public` is
only read: the gate's shards start from it at the same time.

### Re-recording overwrites the fixture dir

`createFixtureProxy` wipes `mock/fixtures/<testName>/` on record-mode
start. If you have hand-generated variants (via
`generate-voted-variants.mjs`), re-running record for the base will not
touch them, but re-running the generator will wipe and regenerate them
from the fresh base.

### A FAILING assertion during record wipes earlier fixtures

The proxy flushes the fixture dir on every worker teardown, and
Playwright starts a fresh worker after each FAILED test. So if a spec
has assertions that fail mid-record, each failure tears down the worker,
the next worker re-flushes the dir, and only the LAST test's RPCs survive
— replay then dies with `No recorded fixture` for everything else. The
whole existing suite hides this because its specs pass in record.

This bites any spec that intentionally asserts a NEGATIVE (e.g. SSR-gap
checks that expect content to be MISSING). Two fixes, used together by
`ssrChecks.spec.ts`:

- Gate assertions off while recording so every test passes and one worker
  records the full set: `import { isRecordMode }` and `if (isRecordMode)
  return;` before the assertion (wrap it in a helper).
- Mark known-failing cases `test.fail(!isRecordMode, '…')` — expected on
  replay (suite stays green, regression flips it red), no-op on record.

### `networkidle` never comes once the sign-in dialog is open

Opening the login dialog starts hb-auth's worker (`/auth/releasable-worker.js`,
which imports hb-auth's `/auth/worker.js`), whose request stays open, so
`page.waitForLoadState('networkidle')` (and `settleAfterLoad`) time out after it. Settle on a UI assertion plus a
`requestIdleCallback` instead, as `cspNonce.spec.ts` CSP-03 does.

### Counting hb-auth workers and their WASM: CDP targets, and a counter in the script

A page's hb-auth SharedWorkers are not in `page.workers()`, and a `.wasm` route or
page-side `WebAssembly` patch never sees beekeeper, which runs in the worker.
`hbAuthWorkerRelease.spec.ts` lists the running workers from a browser CDP session
(`Target.setDiscoverTargets`, `shared_worker` targets) and appends a WASM counter to
`releasable-worker.js` with `context.route` + `route.fetch()`, read over a
`SharedWorker` connection from the page. It plays another app's write by writing
`hbauth-safe-storage-generation` from a second page that runs no app code
(`/auth/worker.js`): a blog page there would be another blog tab, which keeps its
worker running. Don't attach to a shared worker target and call
`Runtime.queryObjects`: it crashed the renderer.

### SSR-correctness checks (ssrChecks.spec.ts)

`ssrChecks.spec.ts` asserts what the SERVER renders into the initial HTML
by running with `javaScriptEnabled: false` — JS off means the DOM is the
server response, so a visible element was SSR'd and a missing one is
client-only. Record via `api.openhive.network` (`FIXTURE_UPSTREAM`) —
api.hive.blog returned 502 "connection pool" errors that poisoned the
fixtures. Confirmed client-only gaps (data fetched server-side, rendered
only after hydration) are marked `test.fail()`: `/@user/communities`,
`/@user/notifications`, `/roles/[community]` (React Query Hydrate), plus
the user-profile body, the community info sidebar (gated on a client-only
getSubscribers), and classic search results. SEO: `meta description` + OG tags
SSR fine (SSR-23/19/21/22), and so does `<link rel="canonical">` (SSR-24; the exact
URLs are guarded by `ssrSeoGuard.spec.ts`), but `<meta name="robots">` is never
emitted (no `robots` in metadata, no robots.txt route) — documented as the
`test.fail` gap SSR-25.

### SSR safety / hydration / error-fallback specs (P1 set)

Three sibling specs extend the SSR coverage beyond "what renders":

- **`ssrSafety.spec.ts`** — pure HTTP (Playwright `request` API, no browser).
  Reuses the **`ssrChecks` fixtures** (read-only on replay, safe to share the
  dir). Asserts status codes (200; SAFE-03 expects 404 but is `test.fail` — see
  soft-404 below), no secret leakage in server HTML (iron-session `Fe26.2`
  seal, WIF, cookie password), and that the personalized `/trending/my` is not
  publicly cacheable (no `public`/`s-maxage`) and renders different HTML per
  `observer` cookie. Log in at HTTP level by sending `cookie: observer=<user>`
  — `getObserver`'s primary path reads that lightweight cookie, no iron-session
  needed.
- **`ssrErrorFallback.spec.ts`** — graceful degradation when a SECONDARY
  server fetch fails. Uses the **`ssrChecks_discussionError`** overlay
  (patches `bridge.get_discussion` for `test-ako-post` → HTTP 503 by its
  recorded requestHash); the post route tolerates it (`Promise.allSettled`)
  so the article still server-renders at 200. SAFE-08 (JS on) makes the PRIMARY
  `/trending` feed fetch unreachable via `failRequests`: the document is a 503 and
  its "Reload page" retry recovers the feed without a full reload.
- **`ssrProfileFollowCount.spec.ts`** — pure HTTP, `userProfileTabs` fixtures.
  SAFE-11 drops every `bridge.get_profile` call via `failRequests`: `/@hiveio`
  still renders at 200, with both follow counts marked unavailable
  (`profile-follow-count-unavailable`) instead of 0. SAFE-12 is the control:
  the recorded follower count renders when the read succeeds. SAFE-15 (on the
  `:3001` cache-on server, skipped without it) checks such a degraded profile
  is not cached: the next anonymous read shows the real counts.
- **`ssrProfileNotFound.spec.ts`** — JS on, `userProfileTabs` fixtures. SAFE-13:
  `/@nosuchuser1078` (a valid name recorded as having no account) is a 404 with
  the not-found page and the `Page not found - Hive Blog` title. SAFE-16:
  `/this-page-does-not-exist-xyz` (no `@`) and `/@nosuchuser1078/posts` are the
  same 404 with the same title. `toHaveTitle` reads `document.title`: the server
  HTML takes the title from `app/not-found.tsx`, the client from the profile
  layout's `generateMetadata`, so both must return `PAGE_NOT_FOUND_METADATA`. The
  `/posts` page prefetches the missing account's posts alongside the layout's
  404; that unrecorded `bridge.get_account_posts` is an accepted miss. SAFE-14: with `database_api.find_accounts` dropped,
  `/@hiveio` answers 503 with the profile load error (`profile-load-error`) and
  its retry, not the not-found page. The account lookup runs in the profile
  layout, so its error is caught by `app/[param]/error.tsx`, which renders the
  profile error for the `(user-profile)` segment. The trending /
  `list_communities` recordings in the dir are copies from `ssrRouting` for the
  calls that page makes.
- **`feedCache.spec.ts`** — pure HTTP against the `:3001` server, `login`
  fixtures (they hold `/trending` for both `hive.blog` and `guest4test`).
  Anonymous feed renders are cached server-side, logged-in ones are not. Serial;
  every test first waits out the cache's TTL + stale window, so state never
  leaks between tests. Skipped when `feedCacheBaseURL` is unset (the AIDEV stack
  config, unless `DENSER_FEED_CACHE_BLOG_URL` names such a server).
- **`ssrLocale.spec.ts`** — pure HTTP, reuses the `ssrChecks` fixtures
  (`NEXT_LOCALE` doesn't change RPC params). Asserts the server resolves the UI
  language from the `NEXT_LOCALE` cookie: `<html lang="es">`, `<html dir="rtl">`
  for `ar`, the body copy is actually translated server-side (`all_posts` →
  "todos publican", no English leak), and the locale-varying feed is not
  publicly cacheable (sibling of SAFE-05/06 for the observer cookie). All
  positive — i18n SSR works here.
- **`ssrRouting.spec.ts`** — JS **enabled**; App Router client navigation
  (Obszar 5). Soft-navigates by clicking the first feed post's title link
  (`post-title` -> `<a>`) and checks: a `window.__nav` sentinel survives a soft
  nav but not a `reload()` (proves soft vs hard), back/forward restore route +
  content, and a hard URL entry renders the same article as the soft click. Own
  recorded `ssrRouting` fixture dir (JS on — soft nav fetches the destination's
  RSC, whose server render hits the proxy). Record-time assertions gated via an
  `onReplay()` wrapper (same worker-wipe reason as the others).
- **`ssrHydration.spec.ts`** — JS **enabled**; listens on `console`/`pageerror`
  for React hydration-mismatch signatures (minified #418/#423/#425 + dev text)
  while the page hydrates. Needs its **own** `ssrHydration` fixture dir recorded
  **with JS on** (a superset of the JS-off corpus — the browser also fetches
  through the proxy). Assertions are gated off during record (`if (isRecordMode)
  return`) per the worker-wipe rule. Record:
  `FIXTURE_MODE=record FIXTURE_UPSTREAM=api.openhive.network pnpm exec playwright test --config=playwright.fixture.config.ts ssrHydration`,
  then trim, then replay.

- **`ssrSeoGuard.spec.ts`** — JS **disabled**; guards SEO against React 19
  Suspense outlining (a route-level `loading.tsx` moves the finished feed into
  `<div hidden id="S:…">` that only `$RC` reveals). For `/trending`, `/hot`,
  `/created`, a community feed, a tag feed, a post and a profile, every
  recorded post must be in the raw HTML with no `hidden`/`<template>`
  ancestor, and `<title>`, meta description, `og:title`/`og:image` must be in
  `<head>`. Replay-only: `ssrSeoGuard` is an additive overlay on `ssrChecks`
  built from files copied out of other recordings (see its `_index.json`).
  The `-RETRY` / `-503` variants drop the feed's `bridge.get_ranked_posts` once
  (still a full 200) or always (503 + `Retry-After`, never a post-less 200).
- **`communityDescription.spec.ts`** — the community sidebar's description is
  server-rendered: its HTML with JS off and after hydration must equal the
  HTML the client-side renderer used to produce, and the page loads no
  renderer chunk. Replay-only: `communityDescription` overlays `ssrSeoGuard`,
  giving hive-139531 a description with links, an image, code, a table and
  embeds (see its `_index.json`); `initialChunksTag.spec.ts` uses it too.
- **`listedAccountReply.spec.ts`** — the server leaves the body of an account on
  the compromised-accounts list out of the rendered HTML; the browser renders it
  when the reply is revealed. Replay-only reuse of `liteSocial`, whose swarmpost
  discussion holds a real scam reply by hellene8 (on the in-repo list).
- **`syntaxHighlight{Post,Editor,Comment}.spec.ts`** — fenced code blocks
  tagged with a language are highlighted by Shiki (`pre.shiki`; helpers in
  `support/syntaxHighlightContext.ts`). `Post` reuses `communityModeratePostFeed`
  (gtg's HF28 post, 16 `bash`/`ini` blocks): server HTML, hard load, client
  navigation from the community feed, no Shiki script loaded, the theme switch
  recolouring in place. `Editor` (`postCreate`) and `Comment` (`commenting`)
  type js/python/html/cpp/untagged/unknown blocks and check the client render of
  the preview and of the posted reply, cpp included (the browser highlights in a
  Web Worker, `lib/browser-code-highlight.ts`). `Editor`'s HL-06 pastes lines that
  stall their grammar's regexes for minutes: they stay plain, the main thread free.
  Every body on a post page carries
  `id="articleBody"`: scope post-body checks with `PostPage.articleBody` (the
  first), or comments' blocks are counted too.
- **`syntaxHighlightBudget.spec.ts`** — the highlight budget of a post page:
  `syntaxHighlightBudget` overlays `communityModeratePostFeed` (0003/0004:
  the HF28 post with 30 one-line python blocks and a dense 15 KiB js block
  appended). The server highlights 40 blocks and sends the rest plain; the
  browser highlights deferred ones in its highlight worker, keeps the server's,
  leaves the dense block plain (output size bound) and the task that
  highlights them is no long task over 100 ms (PerformanceObserver).
- **`syntaxHighlightStopped.spec.ts`** — a body whose server highlighting was
  stopped is left to the browser: `syntaxHighlightStopped` overlays
  `syntaxHighlightBudget` (0003/0004: the HF28 post as a Go block whose line
  stalls the grammar, then a ts and a js block). The server stops its thread on
  the Go block (and, after a second stop, caches it plain); the browser's worker
  highlights the ts and js blocks and ends itself on the Go block, which stays
  plain, with no long task over 100 ms. Each distinct stalling block costs the
  server at most two stops, below the highlighter's stop limit per minute.
- **`feedNavigation.spec.ts`** — JS **enabled**; replay-only on the
  `homeMainPage` recording. Holds the `/hot` feed call (see "observe a pending
  state" recipe), asserts the `feed-navigation-pending` skeleton, then the Hot
  feed and no hydration errors.

**Soft-404 finding:** this build serves `notFound()` with HTTP **200** plus the
not-found page body (verified for invalid handles, missing permlinks and an
injected transport error alike — all 200, even with `maxRedirects:0`). Likely
the runtime-CSP middleware (`@hive/middleware` `createMiddleware`) flattening
the status. SAFE-03 documents it as a `test.fail` gap; the transport-error →
5xx `ServiceUnavailable` contract (hive/denser#926) therefore can't be asserted
at the HTTP level here — it's pinned instead by a unit test on `isTransportError`
(`packages/transaction/lib/wax-errors.test.ts`, run via `pnpm --filter @hive/transaction test`).

---

## Record / regenerate workflow

Normal cycle after changing infrastructure or app code that affects
fixtures:

```bash
# 1. Re-record the base fixture dir (requires network to api.hive.blog).
#    Per-spec form — bypasses the script chain that would otherwise wipe
#    all committed fixtures, see "Record fixtures" warning above:
cd apps/blog && FIXTURE_MODE=record pnpm exec \
  playwright test --config=playwright.fixture.config.ts postVoting

# 2. Trim active_votes to keep fixtures small (5 voters per post):
node apps/blog/playwright/tests/support/fixture-auth/trim-fixtures.mjs \
  apps/blog/playwright/tests/mock/fixtures/postVoting

# 3. Regenerate overlay variants from the trimmed base:
node apps/blog/playwright/tests/support/fixture-auth/generate-voted-variants.mjs

# 4. Verify replay passes:
pnpm --filter @hive/blog test:fixture -- postVoting
```

**Always run step 3 after any base re-record.** Skipping it leaves variants
pointing at old `paramsHash` values that no longer exist in the base — the
patches silently become no-ops and tests stop exercising the pre-state they
were meant to set up. The loader catches this at replay start with
`STALE OVERLAY` warnings, but the test itself may still pass against the
un-patched base response.

Headed mode for debugging:

```bash
pnpm --filter @hive/blog test:fixture:headed -- postVoting
```

---

## What to add when extending coverage

**New operation type** (e.g. `custom_json`, `transfer`, `comment`):
generalize `expectVoteOperation` into `expectOperation(call, {type, ...fields})`
or add a sibling helper in `broadcast-interceptor.ts`. Keep the canned-result
map in sync if the new operation's broadcast path needs a different stub.

**New pre-state** (e.g. user is subscribed to a community): add a flag
to the generator `VARIANTS` entry and teach the loop to patch the
relevant fixture file. Keep patches surgical — modify the smallest set
of files that makes the pre-state visible to the UI.

**Pre-voted with a specific author/permlink**: patch both
`bridge.get_ranked_posts` (active_votes) **and**
`database_api.list_votes` (response). Only patching one or the other
leaves the component in an inconsistent state.
