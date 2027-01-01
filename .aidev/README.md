# denser under AIDEV

`.aidev/project.yaml` is denser's AIDEV profile. The suites it binds run in
common-ci-configuration's shared `node-test-tools-browser:develop` image
(`environment.kind: shared`), or in the digest-pinned fallback
`registry.gitlab.syncad.com/hive/denser/aidev-tests` (`.aidev/runtime/`), offline,
and write junit under `test-results/`.

## The shared test image (`kind: shared`)

`node-test-tools-browser` is ccc's `node-test-tools` (Node, pnpm, Playwright with
its Chromium headless shell, the image CI's Node jobs run) plus Playwright's full
Chromium (`CHROME_PATH=/usr/local/bin/chromium`) and Lighthouse on `PATH`. AIDEV pins
the tag to a digest once per workflow, fills the host's pnpm store from
`pnpm-lock.yaml` with the profile's `packages.fetch` (online, at the suites'
workspace path) and runs every suite with that store mounted read-only at
`/opt/pnpm-store` and `--network none`, as the caller's uid (aidev's
`docs/operations/shared-test-images.md`). The suites install from it with
`.aidev/pnpm-deps.sh`, which passes `--store-dir /opt/pnpm-store` and exports the
environment the fallback image sets (`HOME` when it is not writable,
`PLAYWRIGHT_BROWSERS_PATH`, `NEXT_TELEMETRY_DISABLED`, `TURBO_TELEMETRY_DISABLED`,
`DO_NOT_TRACK`, no `packageManager` switch), so they need nothing else from either
image. Lighthouse (`lighthouse_fixture`) runs on the image's full Chromium: on the
headless shell its pages load lazy images (`/p/…?format=webp&mode=fit&width=640`)
the `lighthouse` recording lacks, so the pass would not be hermetic.

`pnpm install` registers the checkout in the store (`v10/projects/`), which works on
the read-only mount only because the fill runs its fetch at the suites' workspace
path. A lockfile change needs no new image on the shared route: the next fill
fetches it.

## The fallback image (`runtime/`)

`environment.fallback` runs when the shared route cannot be had on a host (the tag
does not resolve, the pull or the store fill fails). `runtime/Dockerfile` builds it on
`node-test-tools:develop`, adding Playwright's full Chromium, Lighthouse 13.5.0 under
`/opt/lighthouse` and every package `pnpm-lock.yaml` resolves, fetched into a store
at `/opt/pnpm-store`, the path the shared route mounts its store at. The build is
published as `registry.gitlab.syncad.com/hive/denser/aidev-tests` and pinned by
digest in `project.yaml` (`environment.fallback`) and the compose stacks (`x-image`);
the integration site's follow mode runs it too
(`stack/integration/follow/environment-image.sh` prints `environment.fallback`). Its
tag is `aidev-` plus a hash of its inputs: `runtime/Dockerfile`, `pnpm-lock.yaml`,
`pnpm-workspace.yaml`, `.npmrc` and the digest the base tag names.
`runtime/build.sh` looks that tag up in the registry first and builds nothing when it
is there; `build.sh --tag` prints the tag. The registry cleanup policy keeps
`aidev-*` tags, so a pinned image isn't expired.

Otherwise `build.sh` builds with `region_build` and, with `--push`, publishes with
`region_push`: the two functions `aidev project scaffold` prints (aidev's
`docs/operations/onboarding-an-external-project.md`, "Images"), copied verbatim.
`region_build` builds through the region's GitLab image cache when
`AIDEV_IMAGE_CACHE_BY_REGION` names one (a plain `docker build` otherwise) and loads
the image into dockerd. `region_push` pushes it from there with `aidev image push`,
which uploads the largest blobs first, checks every blob again before writing the
manifest and uploads again the ones the registry dropped, then seeds the region's
cache with the digest. Never push this image with `docker buildx build --push` or
`docker push`: GitLab's registry deletes a new blob no manifest names yet a few
minutes after its upload, so a multi-GB push from docker or BuildKit is refused at its
manifest with `blob unknown`, and a rerun hits the same race.

### Changing dependencies (lockfile + fallback bump)

The fallback's store installs only the lockfile it was baked from. **Rebuild the
fallback, or drop it, in the same commit as any `pnpm-lock.yaml` change.** AIDEV
holds `fallback` to the lockstep rule: one the lockfile moved past is dropped (a
pending `environment.fallback` change), and a shared-route failure then refuses the
slot. The stacks and follow mode have no shared route: with a stale `x-image` the
dev stack's offline install fails, and follow mode would build on a store that lacks
the new packages.

1. Run `.aidev/runtime/build.sh --push` (needs push rights on the registry). Its last
   stdout line is `registry.gitlab.syncad.com/hive/denser/aidev-tests@sha256:<digest>`,
   building and pushing (through `region_push`) only when no image for these inputs
   exists yet.
2. Put that reference in `project.yaml` `environment.fallback` and in the `x-image`
   line of `dev-stack.compose.yml` and `test-stack.compose.yml`, and commit them
   together with the lockfile change.

The workflow (or person) that changes the lockfile runs `build.sh --push` itself; no
CI job builds this image. AIDEV-driven development doesn't use GitLab CI (see
"CI" below). Dropping the fallback means moving the stacks and follow mode off it
first: they need an image whose store matches the lockfile.

## Hand-off to develop

`develop` is protected, fast-forward only and needs a green pipeline, so AIDEV
never pushes it. The profile declares `branches.handoff: develop`, and
`aidev handoff denser --session <name>` hands `aidev/integration` off to it: it
merges `develop` back into the session first if `develop` has moved, promotes,
then opens or updates the MR to `develop`, starts its pipeline and arms
auto-merge. `aidev handoff status denser` shows where that MR stands; `--dry-run`
changes nothing. While the MR is open, a promote waits for it (see the aidev
`project-handoff.md` operations doc).

`develop` is the development branch, not the release. `main` is denser's
release; people sync it from `develop` by their own process, and AIDEV never
touches it.

## CI

GitLab CI is not part of AIDEV-driven development. `ai/*` and `session/*` branches
never run a pipeline, and a push to `aidev/integration` (every promote) doesn't
start a branch pipeline either; the slots in `project.yaml` are the verification.
CI still runs for `develop`, `main`, tags and other branches.

The one exception is the hand-off: an MR from `aidev/integration` into `develop`
gets a merge-request pipeline when it is opened and again on every push
to `aidev/integration` while it stays open. It runs the same gating jobs as a
`develop` pipeline: the image builds, unit tests, the blog and wallet fixture
suites and the stable e2e suites. It doesn't run the deploy jobs, which only run on
`develop`/`main` branch pipelines. So "pipelines must succeed" is met and
auto-merge fires on success with no manual trigger. With no such MR open, a promote
runs no pipeline at all. `glab ci run -b aidev/integration` still starts a branch
pipeline by hand when one is wanted.

A job without `rules:` runs only in branch and tag pipelines. A new job that must
gate this MR needs explicit rules, or must extend `.node-job`, which has them.

CI's Lighthouse jobs (and the per-MR Lighthouse comment) have no rules, so they
don't run in this pipeline. Instead the integration site measures every promoted
revision itself: see "Lighthouse after each promote" in
`stack/integration/README.md`.

## Live dev stack (`sandbox.dev`)

An AIDEV implement session gets a running blog and wallet built from its own
working tree: `next dev` with hot reload, against the fixture replay proxy
(recorded Hive API responses, no network). It comes from the pinned image with
the checkout bind-mounted; no image is built. Compose file:
`.aidev/dev-stack.compose.yml`.

The session's shell has:

| Variable | What |
|---|---|
| `DENSER_DEV_BLOG_URL` | the blog, `http://127.0.0.1:<port>` |
| `DENSER_DEV_UI_URL` | the blog and the wallet on one origin, `http://127.0.0.1:<port>/` (below) |
| `DENSER_DEV_FIXTURE_URL` | the fixture proxy's control address |
| `DENSER_DEV_STACK_PROJECT` | the stack's compose project |
| `DENSER_DEV_CHECKOUT` | the checkout as the docker daemon sees it |

**Open a page.** `curl -s "$DENSER_DEV_BLOG_URL/trending"`. Edits under `apps/`
and `packages/` recompile on the next request (a few seconds).

**Run fixture specs against it** (from the checkout root; paths relative to
`apps/blog`; extra arguments go to `playwright test`):

```bash
.aidev/dev-stack-spec.sh playwright/tests/fixture/postDetail.spec.ts
.aidev/dev-stack-spec.sh playwright/tests/fixture/postDetail.spec.ts -g ANON-POST-07 --retries=0
```

Playwright runs in the pinned image inside the stack's network namespace, so the
topology is the fixture suite's own (blog on `localhost:3000`, proxy on
`localhost:8200`), and each spec is served its own recording. Traces land in
`test-results/dev-stack/`. This checks a change in seconds; the verdict is still
the `full` slot's `fixture_e2e` suite, which runs a production build.

**Which recording the stack serves** when no spec is running: `ssrChecks` (feeds,
a post, a profile, a community). Switch it:

```bash
curl -s -X PUT -H "x-aidev-fixture-token: $(.aidev/dev-stack-token.sh)" \
  "$DENSER_DEV_FIXTURE_URL/__aidev/fixture-set/loggedInUserProfile"
curl -s "$DENSER_DEV_FIXTURE_URL/__aidev/status"
```

The proxy's control requests are for scripts: one carrying an `Origin` header
(any a web page sends) answers 403, and every one but `GET /__aidev/status` needs
the stack's token, which the proxy generates at each start and
`.aidev/dev-stack-token.sh` prints. A stack started from a tree older than the
token has none and ignores the header; it needs it once restarted.

Recordings are the directories of `apps/blog/playwright/tests/mock/fixtures/`.

**Open it in a browser.** A browser (e.g. ad-hoc Playwright) on
`$DENSER_DEV_BLOG_URL` hydrates the page and makes its client API calls: both
apps' `allowedDevOrigins` let next dev serve `/_next/hmr` to `127.0.0.1` and
`localhost`, and
`.aidev/run-dev-stack.sh` checks it. With fixture data those calls go to
`http://localhost:8200`, which is the proxy only inside the stack's network, so
in-page data from a browser on the host needs live data (below); for fixture
data check interactive behaviour with `.aidev/dev-stack-spec.sh`.

**Blog and wallet on one origin (`DENSER_DEV_UI_URL`).** The `edge` service
(caddy, `.aidev/dev-stack.Caddyfile`) routes `/wallet` and `/wallet/*` to the
wallet's next dev (`NEXT_PUBLIC_BASE_PATH=/wallet`, on `:4000`) and everything else
to the blog, which stays at the root with no base path. Through it:

```bash
curl -s "${DENSER_DEV_UI_URL}trending"                        # the blog
curl -s "${DENSER_DEV_UI_URL}wallet/@guest4test1/transfers"   # the wallet
```

The blog's Wallet links are `/wallet/…` (`REACT_APP_WALLET_ENDPOINT=/wallet`), so
they stay on whatever origin the page was opened at. The wallet's Blog links go
through `new URL()` and must be absolute: `REACT_APP_BLOG_DOMAIN` is the edge's
address, `http://127.0.0.1:<UI port>`, or `DENSER_DEV_UI_ORIGIN` when that is set.
Both apps share the origin, so what a sign-in on the blog stores (cookies,
`localStorage`) is the wallet's too, as on the integration site.

- **The wallet starts on its first request.** Until something opens `/wallet`, a
  placeholder holds `:4000` (`.aidev/blog-serve-dev.sh`, `DENSER_DEV_START_ON_REQUEST`)
  and `wallet-ready` is healthy without asking. The first request starts next dev;
  the edge retries it for up to 120 s, and it is answered in ~15 s, cold. Then
  `wallet-ready` warms the wallet's profile pages, proposals and witnesses.
  Measured on steem-3 (2026-10-14, `docker stats` usage, sampled every second, cold
  `.next`): with both apps compiling at boot, blog and wallet each reached their
  3 GiB `mem_limit` and the stack peaked at 6.2 GiB, past the 5.5 GiB a dev stack
  is admitted for (`sandbox.dev.memory`, default). Started lazily, the stack peaked
  at 3.2 GiB up to ready and 4.6 GiB with the wallet started, both apps' pages
  open in a browser and postDetail run; settled, ~1.2 GiB blog and ~1 GiB wallet.
  No OOM kill.
- **Viewing a session's stack from another machine.** The profile declares the
  edge as the stack's UI (`sandbox.dev.ui: {port: UI, path: /}`). On your own
  machine, with ssh access to the session host:

  ```bash
  aidev session devstack <session> open    # forwards the UI port over ssh, prints http://localhost:<port>/
  aidev session devstack <session> close   # ends the forward (also: open --stop)
  ```

  The blog is at that URL's `/` and the wallet at `/wallet`. `aidev session
  devstack <session> status` shows the declared `ui:`. Both apps admit `localhost`
  as a dev origin, so the forwarded pages hydrate and get HMR; the wallet's Blog
  links still name `127.0.0.1:<UI port>` unless the session's stack sets
  `DENSER_DEV_UI_ORIGIN` (`aidev session devstack <session> env set`).
- **Opened at another host or port** (a routable name): next dev serves its HMR
  socket and dev chunks only to `localhost`, `127.0.0.1` and the host names in
  `DENSER_DEV_ALLOWED_ORIGINS` (comma- or space-separated, read by both apps'
  `next.config.js`, which list `localhost` and `127.0.0.1` themselves); for others
  it logs `Blocked cross-origin request` and HMR fails. Start the stack with, e.g.,
  `DENSER_DEV_ALLOWED_ORIGINS=devbox.example DENSER_DEV_UI_ORIGIN=http://devbox.example:9400`
  so the wallet's Blog links name that address too. A forwarded port on
  `localhost` needs only `DENSER_DEV_UI_ORIGIN`.
- **Wallet fixture specs** do not run against this stack: they serve the wallet with
  every API on a closed port that a spec opens a stub on
  (`apps/wallet/playwright.fixture.config.ts`), while here the wallet reads the
  fixture proxy. The `full` slot's `wallet_fixture` suite runs them.
- `DENSER_DEV_BLOG_URL`, `.aidev/dev-stack-spec.sh` and the fixture-set switch are
  unchanged and reach the blog directly, not through the edge.

**Live data instead.** Start the stack with
`DENSER_DEV_API_ENDPOINT=https://api.hive.blog` and both apps talk to the live
API (needs egress; fixture specs then no longer apply).

**Mode: next dev, deliberately; it is not the production build.** The stack
serves `next dev` (Turbopack) so that an edit is visible on the next request
and a spec runs against it in seconds, with no build in between; a production
build would cost minutes per edit. A route therefore compiles on its first
request, and its timings say nothing about production. Use the stack for looking
at pages and quick spec checks; the gate stays the `full` slot's
production-build run (`fixture_e2e`). For production builds of this tree served
live, in the integration site's own topology (blog and wallet behind caddy's
`/blog` and `/wallet` routing, rebuilt as the checkout moves), start
`stack/integration/session-stack.sh up`; see "A session's stack" in
`stack/integration/README.md`. For deterministic timings, the daily
`lighthouse_fixture` (below) measures production builds against recorded data. What was seen while
qualifying the dev stack (#966):

- Playwright output written under `apps/` or `packages/` (tailwind's content
  globs put both in next's watch set) triggers a recompile mid-test; the
  browser then gets truncated chunks (`ERR_CONTENT_LENGTH_MISMATCH`,
  `ChunkLoadError`) and fails e.g. postDetail's ANON-POST-03 (vote buttons),
  -06 (pending banner) and -07 (404 page). `.aidev/dev-stack-spec.sh` writes
  to `test-results/dev-stack/` for that reason; with it postDetail is 7/7.
- The first request to a route compiles it (tens of seconds for the post
  page); `blog-ready` warms the common ones, others pay it inside the spec.
- next dev is Turbopack (Next 16). After postDetail the blog container holds
  about 1.9 GiB (4.2 GiB with 14.2's webpack); a cold compile of many routes
  drives it to its 3 GiB `mem_limit`, which Turbopack usually absorbs (8 specs,
  31 tests, from an empty `.next`, 2026-10-01), but not always (below).

**Staying up.** The blog's command is `.aidev/blog-serve-dev.sh`, not `pnpm dev`
directly. next dev runs its server in a child process. When the kernel's OOM
killer ends that child at the `mem_limit`, the parent neither restarts it nor
fails: it exits 0. Turbopack's native memory is outside `--max-old-space-size`,
so next's own heap-threshold restart does not prevent this. Up to #1132 that
ended the container with status 0 and a "Compiling …" line as its last output.
The stack monitor then recreated the blog, and it answered nothing for about a
minute (seen at least three times, 2026-10-09/10). The script logs each end as
`blog-serve-dev: next dev ended with status N after Ss; OOM kills in this
container: …` and starts next dev again in the same container (about 10 s back
to serving). Three runs in a row shorter than 120 s end the service with status
1 instead, because a restart cannot fix that kind of failure. `docker logs <blog
container> | grep blog-serve-dev` shows whether it happened.

**Health.** `blog-ready` is healthy once `/trending` has answered 200 and the
common routes are compiled, and from then on while the blog answers HTTP at
all. After that first warm-up `/trending`'s status follows the fixture proxy,
not the blog. A switched recording can turn it into an error page, and a
`dev-stack-spec.sh` run killed before its cleanup leaves the proxy relaying to
a worker proxy that is gone, so every API call answers 503. The next
`dev-stack-spec.sh` run puts the stack's recording (`FIXTURE_SET`) back;
`curl -X PUT -H "x-aidev-fixture-token: $(.aidev/dev-stack-token.sh)" "$DENSER_DEV_FIXTURE_URL/__aidev/fixture-set/ssrChecks"`
does it by hand. Each start of next dev writes a new id to `.next/aidev-dev-boot`, and
`blog-ready` warms the routes again for a restarted server.

**When things change.** Source edits hot-reload. A change to `pnpm-lock.yaml` or a
`package.json`, `next.config.js`, the middleware package or the stack's own files
restarts the stack's services (`reload` in the profile; either app's
`next.config.js` and the edge's Caddyfile too), which reinstalls
`node_modules` from the image's store when the lockfile or the image moved, or
when an app no longer resolves the `next`/`react` the lockfile pins
(`.aidev/pnpm-deps.sh`). An install that fails stops the service rather than
starting `next` on a half-linked tree. A lockfile the
image's store cannot satisfy needs a new `environment.fallback`
(`.aidev/runtime/build.sh`).

**By hand**, outside AIDEV:

```bash
export AIDEV_PORT_BLOG=3300 AIDEV_PORT_FIXTURE=8300
docker compose -f .aidev/dev-stack.compose.yml -p denser-dev up -d --wait
DENSER_DEV_STACK_PROJECT=denser-dev DENSER_DEV_CHECKOUT=$PWD \
  .aidev/dev-stack-spec.sh playwright/tests/fixture/homepage.spec.ts
docker compose -f .aidev/dev-stack.compose.yml -p denser-dev down -v
```

Files are written as uid `${AIDEV_UID:-1000}`; set `AIDEV_UID`/`AIDEV_GID` if
your checkout belongs to someone else.

**Verifying the stack itself: `.aidev/run-dev-stack.sh`** (by hand on a docker
host; the `full` slot's `dev_stack` suite until #1432). No suite boots the dev stack, so a dependency upgrade can pass
every gate and still break it (#995). When the candidate changes `pnpm-lock.yaml`,
a `package.json`, `apps/*/next.config.js`, `packages/middleware/`,
`.aidev/runtime/` or the stack's own files, the script boots the stack twice. Each
boot uses a scratch copy under `test-results/dev-stack-work` and its own compose
project, and is torn down afterwards:

- **cold**: the candidate tree with no `node_modules`.
- **upgrade**: `node_modules` installed from the base revision's lockfile in the
  base's image, then the tree switched to the candidate. The switch keeps
  `node_modules` and the marker claims the candidate's lockfile. That is the
  state the stack met on 2026-10-01.

Each boot must be ready within `sandbox.dev.readiness_timeout`. `/trending`, a
post and a community must then answer 200 with their recorded titles, as must
`/trending` and a wallet profile through the edge (the wallet's first request,
which starts it), and postDetail's ANON-POST-01 must pass. In a browser, the post
at `127.0.0.1` and the blog and a wallet page through the edge at both `127.0.0.1`
and `localhost` (what `open` forwards to) must hydrate and open their HMR socket,
with no `Blocked cross-origin request` in either app's log. Every container with a `mem_limit` must stay
under 90% of it; the measured bytes are junit properties. Any other change gets a
skipped "not applicable" case. Junit and logs go to `test-results/dev-stack-suite/`.

Measured on this host (2026-10-01), Next 14 base to Next 16 candidate: 2m47s, all
passing. With the pre-#995 `pnpm-deps.sh`, the upgrade case serves `/trending` as a
500 and fails at the readiness timeout (11m49s in all). A failing boot therefore costs up to
`readiness_timeout`.

The script drives docker, and AIDEV runs a container project's suites under
`docker run --network none` with no docker socket, where it could only report a
skipped "could not run" case. So it is no gate suite since #1432, and a
`docker: true` binding (aidev#14527) is not handed the checkout's host path. Every workflow's live dev stack
(`aidev project devstack`) boots the candidate's tree. Run the script on a docker
host for the cold and upgrade boots (`DENSER_DEV_STACK_BASE=<rev>` picks the base).
Set `AIDEV_HOST_CHECKOUT` when the daemon sees the checkout at a different path.

## Test stack (`sandbox.compose`) and the `full` slot

`full` runs `fixture_e2e` with its shards `fixture_e2e_shard_<k>` and `wallet_fixture`
beside each other, then the advisory `live_e2e`. `unit` and `static` are suites of
`quick`, which a change passes before `full`, and of `canary`, which runs them on the
merged tree. AIDEV starts the stack (`.aidev/test-stack.compose.yml`) lazily, right
before the first `stack: true` suite. Only `live_e2e` declares one, so every
suite before it runs with no stack up, under `--network none`.

**`fixture_e2e` is self-contained and hermetic** (`stack: false`). It builds the
blog (`.aidev/run-blog-build.sh`), and `playwright.fixture.config.ts`'s webServer
serves a copy of the build inside the suite's own container. It does not use the stack
because its fixture proxy is not a service. Each Playwright worker starts one
for its spec's recording
(`apps/blog/playwright/tests/support/fixture-proxy-test.ts:61-95`), and the
app's server side must read that same proxy. A stack server could reach it only
by relaying back into the suite container.

**`fixture_e2e` runs as concurrent shards** (#1429). Each suite of the full slot
that sets `DENSER_FIXTURE_SHARD=<k>/<n>` runs the k-th of n disjoint sets of whole
spec files, split as CI's `blog-fixture-tests` shards are (by
`playwright/tests/support/fixture-shards/durations.json`), but counting the
basepath build and pass of the first shard and the i18n checks of the last
(`DENSER_FIXTURE_{FIRST,LAST}_SHARD_EXTRA_S` in the script). `fixture_e2e` is
shard 1 and makes the builds. It makes the root build and copies it to
`test-results/fixture-shard-builds/<k>/` for each later shard, because every pass's
server rewrites its build's static files and `public/` as it starts. It writes `ok`
(or why there is no build) to `test-results/fixture-shard-builds/state`. Then it
makes the basepath build while the other shards run, puts the root build back in
`apps/blog/.next`, and runs its share and the basepath pass. `fixture_e2e_shard_<k>` waits for a state written after it started (named
timeout `fixture-shard-build`), runs its share against its copy, and writes
`test-results/fixture-shard-<k>/` (junit, `playwright.json`, replay misses).
The shards share `apps/blog` while they run. Each pass keeps its traces in a directory
of its own, `apps/blog/test-results/{shard-<k>,basepath,i18n}`, because Playwright
empties that directory as it starts, and each server's `__ENV.js` is written into the
build it serves, never into `apps/blog/public`. `.aidev/fixture-shard-files.test.mjs`
and `playwright/support/standalone-server.test.ts` (in `unit`) cover both. To
change n, add or drop shard entries, rewrite every `k/n` and name the suites in
`.aidev/test-map.mjs` (`BLOG_SUITES`) and its test.
`.aidev/fixture-shards.test.mjs` (in `unit`) checks that the entries are 1..n.

**A run with arguments reuses the root build** (`run-blog-build.sh --reuse`): a
repeat of a changed spec, a re-run of a failure or an agent's narrowed run. The
marker `apps/blog/.next/aidev-build-complete` names the build and what it was made
from (`.aidev/build-key.mjs`): every file of the checkout, ignored and untracked ones
too, the install, and the environment. Any difference builds again, and the log says
which on its `blog build:` line. A whole run always builds. The Lighthouse pass builds
in the same directory and removes the marker, so the first narrowed run after it
builds once more.
A tool that writes into the checkout between two runs defeats the reuse: if what it
writes cannot reach a build, add it to the exclusions in `build-key.mjs`.
`.aidev/blog-build-reuse.test.mjs` (in `unit`) covers when a build is kept.

**The i18n checks run inside `fixture_e2e` and `wallet_fixture`, advisory** (#1696).
They need the two suites' builds, so they are no suite of their own: two
Playwright projects of each app's `playwright.fixture.config.ts`, present only with
`DENSER_I18N_CHECKS=1` (`.aidev/i18n-checks.sh`). `i18n-layout` (`i18nLayout*.spec.ts`)
renders every route and the main dialogs in the pseudo-locale `xx` (`packages/ui/lib/pseudo-locale.ts`:
every `en` string accented, ~40 % longer, in `[` `]`) and in Polish, at 1280x900, 844x390 and
390x844, in DejaVu Sans (`playwright/support/fonts/`), and fails on visible words that bypass
the translations, on text an element cuts off without a `title`, and on a sideways page
scroll (`playwright/support/i18n-layout.ts`). `pl-locale` runs a list of existing specs that
find their elements by test id again with `NEXT_LOCALE=pl` (`PL_RUN_TESTS`). A run without
arguments runs both after the suite's own pass, against the same build (the blog's in the last
shard), and their result never changes the suite's verdict: it is in the log and in
`test-results/<suite results>/i18n/` (`playwright.json`, `log.txt`), not in `junit.xml`. A run
naming `--project=i18n-layout` (`aidev test run --slot full --suite wallet_fixture --
--project=i18n-layout`) runs just that, and is judged by it; on the dev stack:
`DENSER_I18N_CHECKS=1 .aidev/dev-stack-spec.sh playwright/tests/fixture/i18nLayoutFeed.spec.ts
--project=i18n-layout`. Findings waiting for a fix are listed, with their issue, in each app's
`playwright/tests/support/i18nLayout.ts`. Make the checks blocking after a week of clean runs:
run the two projects in the suite's own pass and drop the separate one.

**`live_e2e`** (`.aidev/run-live-e2e.sh`; declared `mode: advisory` with a fixed `memory: 6g` cap, so neither a
failing spec nor an OOM kill of its container fails the slot) runs the e2e specs the
candidate's change reaches, `--retries=0`, each app's against its stack server:
`blog-live` serves `fixture_e2e`'s build and `wallet-live` `wallet_fixture`'s
(base path `/wallet`), both against the live Hive API; no image is built. The
wallet's live specs open root paths (`/@gtg/transfers`), so `wallet-live` puts
`.aidev/base-path-front.mjs` in front of its server: a path outside `/wallet` is
served from under it, and the specs reach it as `http://walletlive:4000` (their
URL patterns admit no hyphen in the host). Wallet cases are recorded as
`wallet › <name>` next to the blog's. It selects the specs the candidate changed, the specs importing a changed
file (a page object, a helper, `playwright/support`; transitively, by
`.aidev/live-e2e-importers.mjs`), and, when app source (`apps/<app>/**` outside
`playwright/`, or `packages/**`) changed, that app's `SMOKE_SPECS`
(`mainTimeline.spec.ts` and `postPage.spec.ts` for the blog, `wallet.spec.ts`
for the wallet). Those run
`--repeat-each=3`; the smoke set alone runs once. The changed files come from
`AIDEV_CHANGED_FILES_FILE`, which AIDEV's gates publish, else from `git diff`
against `AIDEV_BASE_REF` or `origin/aidev/integration`. With nothing selected,
or no change information, the suite reports a skipped "not applicable" case.
`.aidev/run-live-e2e.test.mjs` (in the `unit` suite) covers the selection.
It needs no build of its own; it serves the ones `fixture_e2e` and
`wallet_fixture` made (`wallet_fixture` writes `apps/wallet/.next/aidev-build-complete`
for `wallet-live` to wait on, as `run-blog-build.sh` does for the blog).

### Which suites and fixture specs a change needs (`.aidev/test-map.mjs`, #1455)

`.aidev/test-map.mjs` maps a candidate's changed paths to the `full` suites it can
reach and to the blog fixture specs (`apps/blog/playwright/tests/fixture/*.spec.ts`)
it can reach. It reads the changed paths as `run-live-e2e.sh` does
(`AIDEV_CHANGED_FILES_FILE`, else `git diff` from the merge base with
`AIDEV_BASE_REF` / `DENSER_TEST_MAP_BASE` / `origin/aidev/integration`). Locally it
diffs the working tree, untracked files included, so uncommitted edits count. Its
graph is `.aidev/import-graph.mjs`, which `live-e2e-importers.mjs` also uses. The
rules are in the script's header. The map only ever widens. A shared package, the
lockfile, root or build config, `scripts/`, `.aidev/`, an unknown path, Playwright
code that no import or config path loads, and Playwright data that no code names all
select every suite and every spec. So do no change information, an empty change, and a
change that is more than documentation but that no rule finds a suite for, such as a
unit test beside the Playwright code.

**In the gate** (`select:` in `project.yaml`): `fixture_e2e` and its shards and
`wallet_fixture` each run
`node .aidev/test-map.mjs select <suite>`. It runs host-side before admission and
exits 0 to run the suite or 77 to skip it, with the reason on its last line. Any
other exit, such as no `node` on the host or a base git cannot resolve, runs the
suite. `aidev test affected` and `aidev test run --slot full` apply the same
selects. Effects:

- An `apps/wallet/**`-only change skips the four blog suites.
- An `apps/blog/**`-only change skips `wallet_fixture`, unless the wallet's
  Playwright code imports the changed file (it imports the blog's
  `locatorSelector`, `csp`, `fixture-proxy`, …).
- A change that reaches a live e2e spec keeps that app's build suite, whose build
  `live_e2e` serves.
- Documentation (`docs/**`, root `*.md`, `CLAUDE.md`, the glossaries) skips all five.

Every blocking suite has a select, so the slot declares `allow_all_skipped: true`: a
documentation-only change skips them all and passes `full` without a run (`quick` still
runs `unit` and `static` on it). The map skips every suite for no other change, and a
test checks that for each kind of path. The blog suites always decide alike, so a shard
never waits for a builder that was skipped.
`.aidev/test-map.test.mjs` (in `unit`) covers each rule, the widen cases, and the
`select:` binding of each suite.

**Recall replay** before the selects landed (2026-11-03). The corpus was 235
changes:

- 85 denser full-slot runs that had a failing suite, from 66 workflows between
  2026-10-14 and 2026-11-02. `activity_runs.metadata.suite_timings` begins on
  2026-10-14. Each run's paths are its candidate's fork-base diff.
- The last 150 first-parent changes on `aidev/integration`.

Results:

- Failing runs: the map selected the failing suite in all 39 cases that this map
  decides (`fixture_e2e` 31, `wallet_fixture` 6, `lighthouse_fixture` 2), with
  0 misses. `live_e2e` (52) and `unit` (3) are not decided here.
- Build dependency: for each change, every app whose e2e specs `live_e2e` selected
  had its build suite selected, 333 of 333.
- Skips across the corpus: the blog suites 13 times, `wallet_fixture` 28 times,
  `lighthouse_fixture` 12 times.

`lighthouse_fixture` was a suite of `full` then; the map no longer decides it.

Most changes touch `packages/` or `.aidev/`, and those run everything. The replay
classifies against the tree at the time of the replay, not each candidate's own tree.

**In the agent's loop**, run only the fixture specs your diff reaches instead of
the whole `full` slot:

```bash
node .aidev/test-map.mjs plan     # the suites, the fixture specs, and the commands that run them
node .aidev/test-map.mjs specs    # just the specs, relative to apps/blog
aidev test run --slot full --suite fixture_e2e -- playwright/tests/fixture/a.spec.ts playwright/tests/fixture/b.spec.ts
```

`plan` prints the exact `aidev test run --slot full --suite fixture_e2e -- <specs>`
line. That run builds the blog, unless the last build is of the same tree, and runs exactly those specs, unsharded and
without the basepath pass, in the suite's image, and it reports their results. It is
not recorded for gate reuse. The specs it lists are the changed specs, the specs
whose imports reach a changed Playwright file, the specs naming a changed recording,
and a changed snapshot's spec. When the change reaches every spec, as app source or
anything shared does, `plan` says so and points at `aidev test run --slot full`,
which keeps the selects above. With a running dev stack,
`.aidev/dev-stack-spec.sh <spec>` is faster still. The gate always runs the whole
`fixture_e2e` suite whenever it selects it. Spec-level narrowing stays out of the
gate until the map has a recall record.

**Opt-in: the fixture suite through the stack.** Set
`DENSER_FIXTURE_VIA_STACK=1`, and bring up the `fixture-relay` profile's
`fixture-proxy` and `blog` services, with the same `DENSER_FIXTURE_PROXY_TOKEN`
in the compose environment and the suite's (the proxy's control token, any
random string). With these, the stack's `blog` serves the
build, and its `fixture-proxy` relays the server side's API calls to the
workers' proxies in the suite container. It is off by default and AIDEV never
starts those services. On the same tree (steem-17, 2026-09-30):

| path | result | time |
|---|---|---|
| standalone (default) | 247 passed / 2 skipped | 8.8 min |
| through the stack | 247 passed / 2 skipped | 9.2 min |

It buys nothing, and it gives the suite egress through the stack network. The
default stays hermetic.

## Flakes, isolated re-runs and quarantine

`fixture_e2e` and `unit` declare in `project.yaml` what AIDEV needs to tell a
flaky test from a broken one (aidev#17008–#17010). These keys are part of each
binding's identity, so on a protected slot adding or changing them is a rebind,
held until an operator approves it.

* **Flakes are recorded per attempt.** `fixture_e2e` runs with `CI=1`, so
  `playwright.fixture.config.ts` retries a failing test once. Besides
  `junit.xml`, `run-fixture-e2e.sh` writes Playwright's JSON report,
  `test-results/fixture/playwright.json`, declared as a `reports:` entry with
  `format: playwright-json`: every attempt reaches `test_results`, not only the
  last one the junit keeps. A test that failed and then passed on the retry is an
  in-run flake. Read them with `aidev flaky-tests --project denser` (the last 7 days;
  `--since 30d` for another window); Test Health shows the same. Ids are the junit's:
  `<spec relative to apps/blog/playwright/tests/fixture/>::<describe › … › title>`,
  e.g. `chatNative.spec.ts::Native Matrix chat client › CHAT-NATIVE-14: …`. The
  basepath pass writes `basepath-playwright.json` beside it, which is not declared:
  its junit cases are prefixed `basepath › `, its JSON ids would not be.
* **Failures are isolated and re-run.** `fixture_e2e`'s `rerun:` (with
  `classify: true`) tells AIDEV how to run failing ids again: the argv is appended
  to `run-fixture-e2e.sh`'s, which passes it to `playwright test` from
  `apps/blog`, so the id above renders as
  `playwright/tests/fixture/chatNative.spec.ts -g "Native Matrix chat client CHAT-NATIVE-14: …"`.
  The failures run once together and, if that fails, each alone; one that then
  passes is pardoned as `passed_solo_failed_parallel`, one that still fails
  blocks. A re-run uses the root build there is when the tree has not changed since
  (see above), and skips the basepath pass. Every shard declares the same `rerun:` and re-runs
  its own failing ids this way, unsharded. A basepath failure (`basepath › <spec>::…`) is not
  re-run: `file_pattern` takes only a bare spec name, so it blocks as before. The
  same argv reproduces a failure by hand, against the dev stack:
  `.aidev/dev-stack-spec.sh playwright/tests/fixture/chatNative.spec.ts -g "…" --retries=0`.
  `-g` is a regex over the title path, so a test whose title extends another's in
  the same spec runs with it.
* **New or changed specs are repeated.** On the quick and full gates, a changed
  `apps/blog/playwright/tests/fixture/*.spec.ts` is run again on its own through
  `rerun:`'s `files` template (`root:` is that directory), so a spec that passes
  once by luck is caught before it lands. Only `fixture_e2e` declares `files`, so
  the shards do not repeat it again.
* **`unit` is not re-run.** Its junit ids name neither a file nor a runner: mocha
  (renderer, transaction) writes `<describe path>::<title>`, and the node:test
  groups and the upkeep check share the suite with ids of the same shape
  (node:test's junit `file=` attribute is not part of the id). A rendered argv
  could not be routed to the runner owning the id, and a `--grep` handed to mocha
  alone exits 0 for a node:test id it matches nothing of, which would pardon the
  failure. Its failures block as they did; it can be quarantined.
* **A known-flaky test can be quarantined.** `honor_quarantine: true` (on every
  binding of `unit` and `fixture_e2e`) makes `.aidev/known_failures.txt` decide: a
  failure of a test listed there is pardoned, with its tracking issue named on the
  verdict, and a suite whose only failures are listed passes (a timed-out or
  OOM-killed run still fails). A listed test that passed is named as an
  unquarantine candidate. Add an entry with
  `aidev test quarantine '<id>' --reason 'see hive/denser#N'` (it commits the
  entry and pushes it; `--no-push` to review it first, `--target aidev/integration`
  for this project's integration branch), spelling the id as the junit does. Remove
  it, by deleting the line in a change of its own, once the test is fixed. The
  ledger is empty until someone adds an entry.

## Deterministic Lighthouse pass (`lighthouse_fixture`)

The integration site's Lighthouse check (`stack/integration/lighthouse.sh`) measures
the live site against the live Hive API and `images.hive.blog`, whose latency and
content change between runs. The `lighthouse_fixture` suite measures the same routes
(`integration` in `scripts/ci-helpers/lighthouse-thresholds.json`, those the recording
covers: `routes` in its `_lighthouse.json`), with the same
Lighthouse (13.5.0, mobile, median of 5 runs), on production builds of this tree served
from recorded data, so two passes differ only by the code and the host's CPU.

```bash
aidev test run --slot system --suite lighthouse_fixture   # build, measure, compare with the baseline
.aidev/run-lighthouse-fixture.sh --route /blog/trending --runs 1   # in the image, narrowed
```

It is the only suite of the `system` slot, which no gate runs: it never decided a landing,
and what it found was growth over many landings, which a daily run sees as well (#2123).
A change that can move page weight or render timings is measured before it lands only when
someone runs the command above. It takes about 8 minutes (both builds with
next's build cache warm, then 30 Lighthouse runs of about 14 s each, 3 minutes more
than the 18 of 3 runs per route); a cold build cache adds a few. Each route's median
also carries the paints the browser observed (`observed-first-contentful-paint`,
`observed-largest-contentful-paint`) next to the simulated LCP the thresholds judge;
an LCP breach whose median observed LCP is under 2.5 s is labelled `simulatedOnly`.

**The daily run.** `.aidev/soak.yaml` has AIDEV run the suite once per UTC day on the tip
of `aidev/integration` and file an issue here for a case that fails (aidev's
`docs/operations/project-soak.md`). What you can rely on:

- *It runs only while a denser session is up.* The scheduler is part of the session's
  worker: it looks when the worker starts and then every hour, and starts the day's run if
  no session has claimed it. A session started later in the day therefore still gets that
  day's run. On a host that already has another project's run going, it waits for a later
  look.
- *A missed day is not made up, but its landings are not missed.* Each run measures the
  tip of that moment, so the first run after a pause covers everything that landed since
  the last one. What lands after the day's run is measured by the next day's, or, when no
  session is up then, on the first day one is.
- *One attempt a day.* A run that ends without results (no image or memory on the host, the
  30-minute limit) is not repeated that day, and neither is one claimed less than 30 minutes before
  midnight UTC, which AIDEV does not start because it could outlast the day. Such a day
  files no issue, so no issue does not prove that a run passed.
- *Which failures file an issue.* One run is enough for each of these: script, image or
  total bytes, requests or CLS past their tolerance; a timing (LCP, TBT, score) past its
  *fails past* limit ("Reading the comparison" below); a breached budget of
  `lighthouse-thresholds.json`; a route with no successful run; a request that left the
  host or that the recording lacks; the heap check; a failed build or start. A timing
  between its tolerance and that limit is an advisory (⚠️ in the log) and files nothing.
  Both limits allow for the host's speed, so an issue that names only timings means
  a slowdown well beyond what the recorded passes show a host to cause.
- *The issue names no commit.* AIDEV looks for the commit that caused a failure through a
  suite's `rerun:` declaration, which this one lacks: the landings since the last passing
  run are the candidates. Find which with the command above on a checkout of each.
- *The results* are read from `junit.xml`, declared under the suite's `artifacts:`, and
  recorded in `test_results` with `phase = 'soak'`. A suite without that declaration
  measures nothing. `aidev project` warns that it does not run the `system` slot for
  projects; the daily run is not one of the phases it means.

**What runs** (`.aidev/run-lighthouse-fixture.sh`, all inside the suite's container
under `--network none`, no docker):

| | |
|---|---|
| `127.0.0.1:8000` | `lighthouse-fixture/site-router.mjs`: the integration site's routing (`/blog`, `/wallet`, else a redirect to `/blog`), caddy's `encode zstd gzip`, and follow mode's `/<app>/_next/static` from the builds' files with their `.br`/`.zst` sidecars (`static-files.mjs`) |
| `:3000`, `:4000` | `next build` of blog (`NEXT_PUBLIC_BASE_PATH=/blog`) and wallet (`/wallet`), packaged and started as follow mode does, with compose.yml's app environment |
| `:8200` | `fixture-proxy-serve.mjs` replaying the `lighthouse` recording: the API endpoint of both apps' server and client (`REACT_APP_API_ENDPOINT`, `REACT_APP_ALLOWED_HIVE_API_NODES`, `REACT_APP_AI_DOMAIN`) |
| `:8201` | `lighthouse-fixture/image-server.mjs` replaying the recorded images: `REACT_APP_IMAGES_ENDPOINT` |

It does not run `stack/integration/session-stack.sh`: that stack is docker compose,
and an AIDEV suite has no docker socket. The topology is the same one, in one
container. Lighthouse runs without its full-page screenshot, which happens after the
trace and loads every lazy image of the page; no metric reads it.

**Determinism.**
- *Data.* Every API call and every image the measured runs make is answered from
  `apps/blog/playwright/tests/mock/fixtures/lighthouse/` (API responses as the
  fixture suite's recordings are; images under `images/`, keyed by path and query,
  so each width a page asks for is its own entry).
- *Time.* The servers' and each page's `Date` start at the recording's instant
  (`_lighthouse.json` `clock`) and advance in real time
  (`lighthouse-fixture/clock.cjs`, preloaded into the servers and injected first
  into each document's `<head>` by the router, about 0.6 KB). "x hours ago", payout
  windows and server/client hydration agree with the data, and requests that carry a
  time match the recording.
- *Nothing leaves the host, asserted:* a request in any Lighthouse report to a host
  other than the three above, a connection the app servers open off the host
  (`lighthouse-fixture/egress-guard.cjs` refuses and logs it), or a replay MISS on the
  API or image server fails the pass (`hermetic` in the result). The servers' own
  `/__aidev/` paths, the harness's readiness and status requests, are never counted;
  the image server's misses are listed by path (`hermetic.missed`). A Chromium update
  can change which lazy images load after the trace (156 loads feed thumbnails and
  avatars 153 did not): a missed path that no report's `network-requests` lists is
  recorded as `prune` records it, a 404 with no body.

**Server heap.** After the Lighthouse runs, `lighthouse-fixture/heap-check.mjs` renders
the blog routes 300 times to warm up, then 1,000 more (16 concurrent), reading
`/blog/api/debug/mem` after forced GCs before and after (the blog server runs with
`--expose-gc` and `DENSER_DEBUG_MEM=true`). When `heapUsed` grew more than 50 MB or the
pending `Timeout`s grew by more than 50, it renders 1,000 more and reads again, and the
case fails only when the same one grew past its bound again: a first reading can be low
by chance, a leak keeps growing. On Node 24 a timer keeps the request it was created in
reachable until it fires, so a render that leaves one behind retains the whole request.
Every reading is in the log, `logs/heap-check.log`.

**Results** in `test-results/lighthouse-fixture/`: `result.json` (the integration
check's shape, `status` `pass` | `breach` | `regression` | `leaked`, plus `hermetic`
and `comparison`), each run's report under `reports/`, the servers' logs under
`logs/`, and `junit.xml` (a case per build step and per route, the route's medians as
properties).

**Reading the comparison.** Each route's medians are compared with
`.aidev/lighthouse-fixture/baseline.json` (`DENSER_LIGHTHOUSE_BASELINE` names another).
A metric regresses when it moves the wrong way by more than
max(relative × baseline, absolute) (`scripts/ci-helpers/lighthouse-compare.js`):

| metric | tolerance | why |
|---|---|---|
| script transfer bytes | 2 KiB | rebuilds of one tree serve byte-identical chunks; passes differ by response-header bytes (≤ 28 B measured) |
| image, total transfer bytes | 2 %, at least 2 KiB (total: 4 KiB) | identical between runs of one tree |
| request count | 2 requests | identical between replayed passes; a lazy image can land on either side of the trace's end |
| LCP | 25 %, at least 500 ms, × host scale | a timing |
| TBT | 50 %, at least 250 ms, × host scale, over the baseline × host scale; fails past twice that tolerance | a timing, and all CPU work |
| CLS | 0.05 | |
| performance score | 10 points down, × host scale; fails past 1.5 times that | a timing |

Each run also keeps Lighthouse's CPU benchmark (`benchmark-index`). A route's *host
scale* is the baseline's median benchmark over this pass's, never below 1, the scale its
LCP and TBT budgets get. On a host at half the baseline's speed, a TBT of 573 ms may
reach 2 × (573 + 287) = 1720 ms before it is an advisory and 2 × (573 + 2 × 287) =
2292 ms before it fails. Advisories are in `comparison.advisories` and do not fail the
pass. Bytes, requests and CLS are judged the same on every host.

The timing limits come from the gate passes still on the hosts on 2027-01-01 (#2125): 33
`result.json` of 2026-12-26 to 2027-01-01, 198 route results on 8 hosts, 98 of them with a
benchmark more than 15% below the baseline's. Beyond what the limits expect of the
host, the worst were 0.32 tolerances for LCP, 1.28 for TBT and 0.80 for the score.

| rule | passes failing on a timing | TBT +500 ms caught, fast / slow hosts | TBT +600 ms | LCP +2 s |
|---|---|---|---|---|
| before: tolerances not scaled, advisory on a host over 15% slower | 1 of 33 | 100% / 0% | 100% / 0% | 100% / 0% |
| now | 0 of 33 | 70% / 99% | 100% / 100% | 100% / 23% |

No pass was known to hold a real timing regression, so the right-hand columns add one to
each route result (TBT × host scale). What the rule misses is a TBT growth of 300 to
500 ms, or a score 10 to 15 points down, with no byte or request past its tolerance; the
log still marks most of those ⚠️. On slow hosts it also misses most LCP growth under 3 s.
Scaling the TBT tolerance alone, even doubled, failed 2 of the 33.
`test_results` kept only the failure messages of the 287 passes from 2026-12-02 on:
the old rule failed a timing in 3, each also failing on script bytes, at 1.01 to 1.42
tolerances, which is an advisory at most now. No daily run was recorded yet.

The output lists every metric as `baseline -> current (delta, tolerance)`, each
route headed by its CPU benchmark and host scale, and marks regressions with ❌. A byte or
request regression is the code. A timing failure with unchanged bytes is worth one
re-run, on a quiet host, before looking for its commit.

**Spread** of two consecutive passes of one tree (steem-3, 2026-10-06; medians of
pass 1 / pass 2, and the range of all 6 runs):

| route | LCP median (ms) | LCP runs | TBT median (ms) | TBT runs | score | JS bytes | image bytes | requests |
|---|---|---|---|---|---|---|---|---|
| `/blog/trending` | 4774 / 5000 | 4613–5152 | 362 / 381 | 344–403 | 74 / 73 | same | same | same |
| `/blog/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit` | 4914 / 4990 | 4913–5285 | 1219 / 1274 | 1138–1298 | 57 / 57 | -14 B | same | same |
| `/blog/hive-163772/@ibarra95/visiting-the-desparramaderos-waterfall-nature` | 7450 / 7360 | 5557–7510 | 598 / 608 | 584–635 | 61 / 60 | same | same | same |
| `/blog/trending/hive-160391` | 3908 / 3906 | 3757–4207 | 612 / 641 | 594–700 | 71 / 72 | same | same | same |
| `/blog/@gtg` | 5916 / 5311 | 5309–5932 | 380 / 379 | 362–393 | 69 / 71 | same | same | same |
| `/wallet/@gtg/transfers` | 6394 / 6429 | 6224–6435 | 732 / 743 | 709–821 | 59 / 59 | same | same | same |

Response bodies are byte-identical; the 14 B are a response header that depends on
whether a chunk came over a new or a reused connection. On a busier host (load
average 15 against 5) the wallet's TBT median was 1742 ms against 730 ms, with LCP
and bytes unchanged: what the host scale above is for. A deliberate
regression, 100 KB of incompressible JavaScript imported by `/trending`'s client
component, was reported as `script-transfer-bytes: 512.7 KiB -> 590.1 KiB (+77.3 KiB,
tolerance 10.3 KiB)` (zstd shrinks base64 to three quarters) and failed the pass,
with LCP and TBT within their tolerances.

**Reproducible builds.** Every build of one tree, cold or warm `.next/cache`, emits the
same `static/chunks` byte for byte; only the random build ID's directory
(`_buildManifest.js` and friends, which App Router pages do not load) differs. Both
apps set `useRunAfterProductionCompileHook: false` in `withSentryConfig` to keep it
so: with Turbopack the hook defaults on and, sourcemaps disabled or not, injects
Sentry debug IDs into every `.js` under `.next`, following Turbopack's
`.next/node_modules/<pkg>-<hash>` symlinks into the workspace `node_modules`
(about 4,600 files of `next`, `dayjs`, `zod`, …). The next build then bundled those
rewritten sources, so the blog's shared JS was ~12 KB heavier on any checkout that
had been built before. A `node_modules` built before that setting keeps the
rewritten files until it is reinstalled from scratch.

**Updating the baseline.** After a change that is meant to move the numbers (or on a
new host): `.aidev/run-lighthouse-fixture.sh --update-baseline`, in the image, and
commit `.aidev/lighthouse-fixture/baseline.json`. It is written only by a pass that is
hermetic and within thresholds. Its `revision` is the commit checked out when it was
measured: a baseline taken with uncommitted changes names their parent, so say here
what the measured tree was.

The current baseline (2027-01-01, `revision` af418aaae) is that tree with #2114's two
trims uncommitted on it. The one before it had failed since `/blog/trending` came 2
bytes past the 2 KiB tolerance, by small steps. Weighed by source map against 0f4c09186
(the previous baseline's tree with its trim), every blog route had grown by about 2.0 KB
and the wallet by 1.4 KB, with no added request. On the layout every route loads:

- Trimmed, 1.2 KB: the server's translation lookup cache (`@ui/lib/i18n-lookup-cache`,
  #2107, 0.5 KB), which the browser downloaded and never called, as Turbopack drops a
  branch on `typeof window` but not one on react-query's `isServer`; and the check of
  which safe-storage workers run (`safe-storage-running-lock` and `worker-release`,
  #2077, 0.7 KB), now loaded when a safe-storage session first asks.
- Kept, intended work: the account menu's lock line (`safe-storage-lock-menu-item`,
  #2075) and its key and lock state (`use-login-authority`, `use-safe-storage-lock`,
  `remembered-key-types`, #2040, #2054, #2076), 1.0 KB; taking back a session a
  sign-out overtook (`late-session`, `session-requests`, #2087), 0.3 KB; signing in again
  once a Google Drive session ended (`sign-in-again` and its toast action and message,
  #2056), 0.4 KB; the keys the tab keeps (`tab-credentials`, #2066, #2081), 0.2 KB; the
  sign-in changed notice (#2091), 0.1 KB.
- Not code: about 1.1 KB is Radix and `react-remove-scroll` at the same versions and raw
  size. Turbopack splits their chunk differently, and the smaller chunks compress less.
- Against it, 1.7 KB left the layout with the active-key check and passkey settings,
  which moved from the account menu to "This device" (#2063).

The one before it (2026-12-19, `revision` 7a3098243) was that tree with #2033's
trim uncommitted on it. Against its predecessor, every blog route's script had grown
by 4.7-4.9 KiB and one request, past the 2 KiB tolerance, from 2026-12-14 on. Weighed
by source map against 31118840d (the previous baseline's tree with its trims), on the
layout every route loads: the kept retry values (`@ui/lib/retry-values`, #1951-#1987,
0.8 KiB), which logout's `destroy-signer.ts` imported for `forgetRetryValuesOf`; the
broadcast failure and settlement messages of the error toasts (#1954-#1964:
`transaction-id-line`, `unconfirmed-broadcasts`, `broadcast-failure-reason`,
`broadcast-failed-message`, about 1.5 KiB); the condenser login notice and its key
choices (#2016, #2031, #2032, about 0.8 KiB); the sign-in method config and the i18n
runtime (a few hundred bytes each). The post pages add the comment mutations' retry
values and server copy (#1955, #1957, about 1 KiB). Trimmed: the retry value storage
and `forgetRetryValuesOf` are in `@ui/lib/retry-value-store`, so logout no longer
brings `RetryValues` and its transaction imports into the layout (0.6-0.7 KiB less on
the feeds, the profile and the wallet; the post pages load `RetryValues` anyway). Not
trimmed: loading the condenser login dialog on use saved about 0.6 KiB but made
Turbopack split the layout over one more chunk, a request on every route. The rest is
intended work. The one before it (2026-12-12, `revision` 1e5ba2330) was that tree with
#1705's two trims uncommitted on it. The one before that (2026-11-16, #1637, `revision`
5b249dcaa, three routes patched by hand on 2026-12-08) had failed on nearly every
landing since, as the routes' script grew by about 31 KiB on the feeds and posts and 37 KiB on the
community feed and the profile. Weighed by source map against ec203422e, two
contributors were loads every visitor paid for and are now made on use: hb-auth and its
safe-storage service (about 10 KiB and one request on every route), which the account
menu's active-key check setting (#1513, #1775) imported statically, and the
smart-signer locale (6.4 KiB and one request on the community feed and the profile),
which the lite actions' failure toast (#1726) preloaded for a refusal it might show.
The rest is spread over intended work: the account menu's key protection, passkey
unlock and active-check items (#1513, #1687, #1703, #1737, #1767-#1790, about 5.7 KiB),
the read path's answer checks, API sets and render deadlines (#1778, #1843, #1846, about
4.9 KiB), the i18n runtime (#1693-#1696, #1842: `Trans` escaping, the pseudo-locale,
locale formatting, the fallback report, 2-4.8 KiB) and the English strings it moved
into the locale file (2.2 KiB). On the wallet, the generic error toast's title now
comes from smart-signer keys (#1734), so the toast for the operations request the
recording answers with a 500 loads that locale. Script transfer bytes and requests
of the baselines:

| route | 2026-11-16 | 2026-12-12 | 2026-12-19 | current baseline |
|---|---|---|---|---|
| `/blog/trending` | 390,492 B, 87 req | 412,117 B, 88 req | 416,477 B, 89 req | 417,326 B, 89 req |
| `/blog/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit` | 479,846 B, 47 req | 501,486 B, 49 req | 506,476 B, 50 req | 507,365 B, 50 req |
| `/blog/hive-163772/@ibarra95/visiting-the-desparramaderos-waterfall-nature` | 479,846 B, 52 req | 501,486 B, 53 req | 506,476 B, 54 req | 507,365 B, 54 req |
| `/blog/trending/hive-160391` | 406,620 B, 50 req | 427,122 B, 51 req | 431,277 B, 52 req | 432,143 B, 52 req |
| `/blog/@gtg` | 401,821 B, 58 req | 423,342 B, 59 req | 427,625 B, 60 req | 428,508 B, 60 req |
| `/wallet/@gtg/transfers` | 450,959 B, 52 req | 476,273 B, 54 req | 468,147 B, 53 req | 468,326 B, 53 req |

In the 2026-12-12 baseline, the other added requests are chunks: Turbopack split the
layout's framework and query code over one more file. On the wallet, the smart-signer
locale is one of them.

To attribute a change in bytes to source files, build both trees with
`productionBrowserSourceMaps: true` in each app's `next.config.js` (the chunks keep
their content, but not their names), run this pass on each with `--runs 1`, and weigh
each chunk a route's report lists by the generated bytes its source map gives each
file, scaled to the chunk's transfer size. Turbopack bundles a module whole, so one
named import of a small helper brings everything else its file holds.

**Refreshing the recordings.** Recording needs egress, so it runs in the image without
`--network none`, from the checkout as the docker daemon sees it:

```bash
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/work -w /work \
    registry.gitlab.syncad.com/hive/denser/aidev-tests@sha256:<environment.fallback digest> \
    .aidev/run-lighthouse-fixture.sh --record
```

`--record` serves the same site with `fixture-proxy-serve.mjs` recording from
`api.hive.blog` (`PUT /__aidev/record/<name>`, `FIXTURE_RECORD_TARGET` for another
node) and the image server recording from `images.hive.blog`, with the clock at the
recording's start. It runs every route as the pass does (5 runs, so feed-cache hits
and misses are both seen), then writes `_index.json` and `_lighthouse.json`. Images
no measured run's report lists (Lighthouse probes lazy images at full size after its
trace) are kept as bodiless 404s (`image-server.mjs prune`), which keeps the set at
about 7 MB. A recording replaces the set: after one, run `--update-baseline` and
commit both. Do it when a route is added to `lighthouse-thresholds.json`: until then
the pass leaves the route out and reports it as a skipped case, `not in the recording`
(`scripts/ci-helpers/lighthouse-fixture-routes.js`; replaying it would MISS). Do it
too when the pages start making API requests the recording lacks.

When only images miss (`hermetic.missed` lists image paths, as when the cards ask for
another format or size), `--record-images` in the same `docker run` keeps the API
recording and its clock: it replays the API, records from `images.hive.blog` only the
image paths the set lacks, and prunes as `--record` does, so images no route fetches
any more become bodiless 404s. It measures every route and takes no other arguments.
Then `--update-baseline`, and commit `images/` with the baseline.
