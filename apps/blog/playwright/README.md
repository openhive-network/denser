# Playwright tests

The blog and the wallet each have two Playwright suites:

| Suite | Specs | Config | Data |
|-------|-------|--------|------|
| fixture | `playwright/tests/fixture` | `playwright.fixture.config.ts` | recorded API responses, no network |
| live e2e | `playwright/tests/e2e` | `playwright.config.ts` | the live Hive API (mainnet) |

Writing fixture specs for the blog: see [tests/fixture/CLAUDE.md](tests/fixture/CLAUDE.md).

## What GitLab CI runs

| Job | Suite | Gates the pipeline |
|-----|-------|--------------------|
| `blog-fixture-tests` (4 shards) | fixture, `pnpm test:fixture:run` against the testenv image's build | yes |
| `blog-fixture-basepath-tests` | fixture `@basepath` specs under `/blog`, `pnpm test:fixture:basepath` | yes |
| `wallet-fixture-tests` | fixture, `pnpm test:fixture` | yes |
| `e2e-tests-blog-stable`, `e2e-tests-wallet-stable` | live e2e, `--grep-invert @flaky` | yes |
| `e2e-tests-blog-flaky`, `e2e-tests-wallet-flaky` | live e2e, `--grep @flaky` | no (`allow_failure`) |

Each job publishes its junit as a GitLab test report.

### Keys and passwords in the artifacts

GitLab masks CI variables in the job log only, and the artifacts of a failed test (the page
snapshot in `error-context.md`, the trace, the reports) hold whatever the test typed. Every config
therefore lists `playwright/support/secret-redaction-reporter.ts` first among its reporters
(`withSecretRedaction()` in `playwright/shared-config.ts`). It replaces with `[redacted]` every
WIF-shaped key or master password, and the value of every `*_WIF_*` and `*PASSWORD*` variable,
in step titles, errors and the files under `test-results/`, before the other reporters write
anything. A new config, or a `--reporter` given on the command line, must keep it first.
It rewrites each test's files as that test ends, so a run killed later (a job timeout or cancel,
which never reaches the reporters' end) keeps no key in the tests it finished; the live e2e jobs'
`after_script` runs the same redaction over `test-results/`, `playwright-report/` and
`blob-report/` (`playwright/support/redact-artifacts.ts`) before the artifacts upload.
`playwright/support/secret-redaction.test.ts` (in AIDEV's `unit` suite) fails a sign-in on
purpose, also in a run killed before its end, and checks that no copy of its key is left.

### Fixture shards

`blog-fixture-tests` runs as 4 jobs on the `/app` tree `blog-fixture-standalone` exports from
the testenv image, so no shard builds. Each shard takes whole spec files, balanced by the seconds
in `tests/support/fixture-shards/durations.json`. Stale durations cost balance, never coverage.
Locally, the same shard runs as `CI_NODE_INDEX=2 CI_NODE_TOTAL=4 pnpm test:fixture:run`.

AIDEV's gate splits the suite the same way (`.aidev/run-fixture-e2e.sh`), but its first shard also
makes the `@basepath` build and runs that pass and its last the i18n checks. The script gives the split their seconds in
`DENSER_FIXTURE_FIRST_SHARD_EXTRA_S` and `DENSER_FIXTURE_LAST_SHARD_EXTRA_S`; CI sets neither.

Give a new spec an entry in `durations.json` when you can: the seconds its tests took in a local run will
do. Without one it still runs, in exactly one shard, and counts as the median spec. A unit test
(`shard-specs.test.ts`) names the specs without an entry, and fails when more than 5 lack one.
`i18nLayout*.spec.ts` files need none: the shards' own pass has no test of theirs.

When the shards' times drift apart, refresh the whole file from recent gate runs. Each host keeps
the junit files of its runs, one directory per shard, under
`/var/lib/aidev/gate-artifacts/promote-gates/<workflow>-full/<run>/artifacts/test-results/`:
`fixture/junit.xml` for shard 1 and `fixture-shard-<k>/junit.xml` for the others.

1. Pick about three runs of the current specs, all on one host class: only the proportions between
   specs matter, and hosts of different speed distort them. The file of 2027-01-01 is from three
   runs on session24 (Ryzen 9 9950X3D, as steem-19).
2. Copy the junit files of all shards of those runs to one directory, each under its own name, and
   take the median per spec.
   Write to a temporary file first; a failed run would leave `durations.json` empty:

   ```bash
   cd apps/blog
   node playwright/tests/support/fixture-shards/durations-from-reports.ts "$TMPDIR"/junit/*.xml \
     > "$TMPDIR/durations.json" \
     && mv "$TMPDIR/durations.json" playwright/tests/support/fixture-shards/durations.json
   ```

   It reads Playwright JSON reports too, such as the 4 CI jobs' `junit/fixture/results.json`.
3. Compare the two extra-work values in `.aidev/run-fixture-e2e.sh` with the same runs: the i18n
   pass's `stats.duration` is in `fixture-shard-<last>/i18n/playwright.json`.

### Live e2e runs on chromium only

`DESKTOP_BROWSER_PROJECTS` (`playwright/shared-config.ts`) defines `chromium`, `firefox` and
`webkit` projects, but every live e2e job's matrix is `PROJECT: ['chromium']`, so CI never runs
firefox or webkit. The screenshot baselines (`*-snapshots/*-chromium-linux.png`) exist only for
chromium, and many specs skip the other two browsers. They remain usable locally
(`pnpm pw:test:local:firefox`, `pnpm pw:test:local:webkit`), with no guarantee that they pass.
The fixture suites define only a `chromium-fixture` project.

## Quarantining a live test (`@flaky`)

A live e2e test that fails because of mainnet data or service health, not because of the
code, moves out of the stable job: put `@flaky` in its title, and above it a comment saying
why, linking the issue that tracks the fix or its fixture-suite replacement:

```ts
// Quarantined (#962): depends on whether @gtg currently has pending comment payouts on mainnet.
test('@flaky Tab Payouts - ReComment Card - Title', async ({ page }) => {
```

A failure caused by the test itself (a race, a stale selector, a wrong expectation) is
fixed instead of quarantined.

The weekly flake report (`scripts/ci/flake-report.mjs`) lists the tests that failed or passed
only on retry in these jobs.
