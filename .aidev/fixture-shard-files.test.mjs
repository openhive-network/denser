// The output directories of the fixture_e2e shards, which run side by side on one checkout,
// driven through run-fixture-e2e.sh in a scratch checkout whose Playwright only does what
// the real one does to its output directory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARDS = 4;
const SPEC = 'playwright/tests/fixture/a.spec.ts';

// Runs in apps/blog. A pass empties its output directory, records a trace there, and fails
// when the trace is gone at its end. With AIDEV_STUB_LATE_FIRST, shard 1's passes start once
// every later shard is recording, and those end after shard 1's last pass.
const PNPM = `#!/usr/bin/env bash
set -euo pipefail
case "$*" in
    "exec react-env --dest "*" -- next build") mkdir -p .next/standalone/apps/blog .next/static; exit ;;
    "exec playwright test "*) ;;
    *) echo "unexpected: pnpm $*" >&2; exit 64 ;;
esac
output=test-results
for arg in "$@"; do
    case "$arg" in --output=*) output="\${arg#--output=}" ;; esac
done
shard="\${DENSER_FIXTURE_SHARD%%/*}"
await() {
    for _ in $(seq 600); do
        [ "$(find "$AIDEV_STUB_DIR" -name "$1" | wc -l)" -lt "$2" ] || return 0
        sleep 0.05
    done
    echo "timed out waiting for $2 of $1" >&2
    exit 65
}
if [ -n "\${AIDEV_STUB_LATE_FIRST:-}" ] && [ "$shard" = 1 ]; then await 'recording-*' ${SHARDS - 1}; fi
rm -rf "$output"
mkdir -p "$output/.playwright-artifacts-0"
echo "$shard $output" >> "$AIDEV_STUB_DIR/outputs"
trace="$output/.playwright-artifacts-0/trace"
touch "$trace"
if [ -n "\${AIDEV_STUB_LATE_FIRST:-}" ] && [ "$shard" != 1 ]; then
    touch "$AIDEV_STUB_DIR/recording-$shard"
    await first-shard-done 1
fi
[ -f "$trace" ] || { echo "ENOENT: $trace" >&2; exit 1; }
[ -z "\${PLAYWRIGHT_JUNIT_OUTPUT_NAME:-}" ] \\
    || echo '<testsuites tests="1" failures="0"></testsuites>' > "$PLAYWRIGHT_JUNIT_OUTPUT_NAME"
`;

const BLOG_BUILD = `#!/usr/bin/env bash
mkdir -p apps/blog/.next/standalone/apps/blog apps/blog/.next/static
touch apps/blog/.next/aidev-build-complete
`;

function scratchCheckout(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fixture-shard-files-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text, { mode });
  };
  for (const file of [
    '.aidev/run-fixture-e2e.sh',
    '.aidev/junit-helpers.sh',
    '.aidev/i18n-checks.sh',
    'playwright/support/timeouts.ts'
  ]) {
    write(file, fs.readFileSync(path.join(repo, file)));
  }
  write('.aidev/pnpm-deps.sh', '');
  write('.aidev/run-blog-build.sh', BLOG_BUILD, 0o755);
  write('bin/pnpm', PNPM, 0o755);
  const sync = path.join(root, 'sync');
  for (const dir of [sync, path.join(root, 'apps/blog')]) fs.mkdirSync(dir, { recursive: true });

  /** Runs one shard's suite; resolves to its exit status and output. */
  const runShard = (shard, args = [], env = {}) =>
    new Promise((resolve, reject) => {
      const childEnv = {
        ...process.env,
        ...env,
        DENSER_FIXTURE_SHARD: `${shard}/${SHARDS}`,
        AIDEV_STUB_DIR: sync,
        PATH: `${root}/bin:${process.env.PATH}`
      };
      delete childEnv.DENSER_FIXTURE_VIA_STACK;
      const child = spawn('bash', ['.aidev/run-fixture-e2e.sh', ...args], {
        cwd: root,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, output }));
    });

  /** The output directory of every pass so far, as `<shard> <directory>`. */
  const outputs = () => fs.readFileSync(path.join(sync, 'outputs'), 'utf8').trim().split('\n').sort();
  return { sync, runShard, outputs };
}

test('a first shard that starts late leaves the traces of the running shards alone', async (t) => {
  const { sync, runShard, outputs } = scratchCheckout(t);
  const late = { AIDEV_STUB_LATE_FIRST: '1' };
  const laterShards = Array.from({ length: SHARDS - 1 }, (_, i) => runShard(i + 2, [], late));
  const first = await runShard(1, [], late);
  fs.writeFileSync(path.join(sync, 'first-shard-done'), '');
  for (const { status, output } of [first, ...(await Promise.all(laterShards))]) {
    assert.equal(status, 0, output);
  }

  // Side by side: none contains another.
  assert.deepEqual(outputs(), [
    '1 test-results/basepath',
    '1 test-results/shard-1',
    '2 test-results/shard-2',
    '3 test-results/shard-3',
    '4 test-results/i18n',
    '4 test-results/shard-4'
  ]);
});

test("a re-run keeps to its shard's output directory, and the log names it", async (t) => {
  const { runShard, outputs } = scratchCheckout(t);
  for (const shard of [1, 2]) {
    const { status, output } = await runShard(shard, [SPEC, '-g', 'A']);
    assert.equal(status, 0, output);
    assert.ok(output.includes(`Playwright output in apps/blog/test-results/shard-${shard}\n`), output);
  }
  assert.deepEqual(outputs(), ['1 test-results/shard-1', '2 test-results/shard-2']);
});
