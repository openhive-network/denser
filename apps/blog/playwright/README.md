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
in `tests/support/fixture-shards/durations.json`; a spec missing there counts as the median one.
Stale durations cost balance, never coverage. When the shards' durations drift apart, refresh
the file from the 4 jobs' `junit/fixture/results.json` (the command is in
`tests/support/fixture-shards/durations-from-reports.ts`). Locally, the same shard runs as
`CI_NODE_INDEX=2 CI_NODE_TOTAL=4 pnpm test:fixture:run`.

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
