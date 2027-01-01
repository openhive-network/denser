// When run-fixture-e2e.sh builds the blog and when it keeps the build there is, driven in
// a scratch checkout whose `pnpm` only records what it was asked to do: a build that is
// wrongly kept would test old code and report a pass.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const aidev = path.dirname(fileURLToPath(import.meta.url));
const SPEC = 'playwright/tests/fixture/a.spec.ts';
const SOURCE = 'packages/ui/button.tsx';
const MARKER = 'apps/blog/.next/aidev-build-complete';

// Runs in apps/blog. `next build` empties .next but its cache, as the real one does; a
// Playwright pass writes into the build it is given, as the real server does.
const PNPM = `#!/usr/bin/env bash
set -euo pipefail
log() { echo "$*" >> "$AIDEV_STUB_LOG"; }
next_build() {
    log "build \${NEXT_PUBLIC_BASE_PATH:-/} shards=$(cat ../../test-results/fixture-shard-builds/state 2> /dev/null || echo none)"
    find .next -mindepth 1 -maxdepth 1 ! -name cache -exec rm -rf {} + 2> /dev/null || true
    mkdir -p .next/cache .next/standalone/apps/blog .next/static
    [ -z "\${AIDEV_STUB_EDIT_DURING_BUILD:-}" ] || echo edited >> "../../$AIDEV_STUB_EDIT_DURING_BUILD"
    [ "\${AIDEV_STUB_FAIL_BUILD:-}" != "\${NEXT_PUBLIC_BASE_PATH:-/}" ] || exit 1
    echo "\${NEXT_PUBLIC_BASE_PATH:-/}" > .next/standalone/apps/blog/server.js
    echo "$RANDOM$RANDOM$RANDOM" > .next/BUILD_ID
}
case "$*" in
    build) echo prebuilt > public/auth; next_build ;;
    "run prebuild") echo prebuilt > public/auth ;;
    "exec react-env --dest "*" -- next build") [ -d "$4" ]; next_build ;;
    "exec playwright test "*)
        served="$FIXTURE_NEXT_DIR/standalone/apps/blog"
        log "serve $(cat "$served/server.js") written=$([ -e "$served/written" ] && echo yes || echo no)"
        echo served > "$served/written"
        [ -z "\${PLAYWRIGHT_JUNIT_OUTPUT_NAME:-}" ] \\
            || echo '<testsuites tests="1" failures="0"></testsuites>' > "$PLAYWRIGHT_JUNIT_OUTPUT_NAME"
        ;;
    *) echo "unexpected: pnpm $*" >&2; exit 64 ;;
esac
`;

function scratchCheckout(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'blog-build-reuse-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text, { mode });
  };
  for (const script of ['run-fixture-e2e.sh', 'run-blog-build.sh', 'build-key.mjs', 'junit-helpers.sh', 'i18n-checks.sh']) {
    fs.mkdirSync(path.join(root, '.aidev'), { recursive: true });
    fs.copyFileSync(path.join(aidev, script), path.join(root, '.aidev', script));
  }
  write('.aidev/pnpm-deps.sh', '');
  write('node_modules/.aidev-pnpm-lock-sha256', 'install\n');
  write('apps/blog/public/favicon.ico', 'icon');
  write(SOURCE, 'button');
  write('bin/pnpm', PNPM, 0o755);

  /** Runs the suite's script and returns what the stub logged, one entry per build or pass. */
  const run = (args, env = {}, expectedStatus = 0) => {
    const log = path.join(root, 'test-results/stub.log');
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, '');
    const childEnv = { ...process.env, ...env, AIDEV_STUB_LOG: log, PATH: `${root}/bin:${process.env.PATH}` };
    for (const name of ['DENSER_FIXTURE_VIA_STACK', 'NEXT_PUBLIC_BASE_PATH']) {
      if (!(name in env)) delete childEnv[name];
    }
    if (!('DENSER_FIXTURE_SHARD' in env)) delete childEnv.DENSER_FIXTURE_SHARD;
    const result = spawnSync('bash', ['.aidev/run-fixture-e2e.sh', ...args], { cwd: root, env: childEnv, encoding: 'utf8' });
    assert.equal(result.status, expectedStatus, result.stdout + result.stderr);
    return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
  };
  return { root, write, run, file: (name) => path.join(root, name) };
}

const builds = (log) => log.filter((line) => line.startsWith('build ')).length;
const ROOT_PASS = 'serve / written=no';

test('narrowed runs on one tree build once, and each serves the build as it was made', (t) => {
  const { run, file } = scratchCheckout(t);
  assert.deepEqual(run([SPEC]), ['build / shards=none', ROOT_PASS]);
  fs.rmSync(file('apps/blog/public/auth'));
  assert.deepEqual(run([SPEC]), [ROOT_PASS]);
  assert.equal(fs.readFileSync(file('apps/blog/public/auth'), 'utf8'), 'prebuilt\n');
  // The run's own variables and outputs are no part of the build.
  assert.deepEqual(run([SPEC, '-g', 'A'], { DENSER_FIXTURE_SHARD: '2/3', AIDEV_RUN: '2', HOSTNAME: 'other' }), [ROOT_PASS]);
});

test('a changed, added or deleted file builds again', (t) => {
  const { run, write, file } = scratchCheckout(t);
  const edits = {
    changed: () => write(SOURCE, 'button 2'),
    added: () => write('packages/ui/new.tsx', 'new'),
    deleted: () => fs.rmSync(file('packages/ui/new.tsx')),
    renamed: () => fs.renameSync(file(SOURCE), file('packages/ui/renamed.tsx')),
    'ignored by git': () => write('apps/blog/.env.local', 'REACT_APP_X=1'),
    lockfile: () => write('pnpm-lock.yaml', 'lock'),
    submodule: () => write('npm-common-config/catalog.yaml', 'catalog'),
    install: () => write('node_modules/.aidev-pnpm-lock-sha256', 'other install\n')
  };
  run([SPEC]);
  for (const [name, edit] of Object.entries(edits)) {
    edit();
    assert.equal(builds(run([SPEC])), 1, name);
    assert.equal(builds(run([SPEC])), 0, `${name}, then unchanged`);
  }
});

test('another build environment builds again', (t) => {
  const { run } = scratchCheckout(t);
  run([SPEC]);
  assert.equal(builds(run([SPEC], { REACT_APP_API_ENDPOINT: 'http://node' })), 1);
  assert.equal(builds(run([SPEC], { NEXT_PUBLIC_SOMETHING: '1' })), 1);
  assert.equal(builds(run([SPEC])), 1);
});

test('a build that failed, was replaced or saw an edit is not kept', (t) => {
  const { run, write, file } = scratchCheckout(t);
  run([SPEC]);

  write(SOURCE, 'button 2');
  run([SPEC], { AIDEV_STUB_FAIL_BUILD: '/' }, 1);
  assert.ok(!fs.existsSync(file(MARKER)));
  assert.equal(builds(run([SPEC])), 1);

  // The marker of the root build over another build's files.
  fs.writeFileSync(file('apps/blog/.next/BUILD_ID'), 'basepath');
  assert.equal(builds(run([SPEC])), 1);

  run([], { AIDEV_STUB_EDIT_DURING_BUILD: SOURCE });
  assert.ok(fs.existsSync(file(MARKER)), 'the stack serves it all the same');
  assert.equal(builds(run([SPEC])), 1);
});

test('a whole run builds, and hands the root build to the shards before the basepath build', (t) => {
  const { run, file } = scratchCheckout(t);
  run([SPEC]);
  assert.deepEqual(run([], { DENSER_FIXTURE_SHARD: '1/3' }), [
    'build / shards=none',
    'build /blog shards=ok',
    ROOT_PASS,
    'serve /blog written=no'
  ]);
  for (const shard of [2, 3]) {
    const server = file(`test-results/fixture-shard-builds/${shard}/standalone/apps/blog/server.js`);
    assert.equal(fs.readFileSync(server, 'utf8'), '/\n');
  }
});

for (const [name, env, status] of [
  ['after a whole run', {}, 0],
  ['after a failed basepath build', { AIDEV_STUB_FAIL_BUILD: '/blog' }, 1]
]) {
  test(`the root build and its marker are in apps/blog/.next ${name}`, (t) => {
    const { run, file } = scratchCheckout(t);
    run([], env, status);
    const next = file('apps/blog/.next');
    assert.equal(fs.readFileSync(path.join(next, 'standalone/apps/blog/server.js'), 'utf8'), '/\n');
    assert.ok(!fs.existsSync(path.join(next, 'standalone/apps/blog/written')));
    assert.ok(fs.readFileSync(file(MARKER), 'utf8').includes(`build=${fs.readFileSync(path.join(next, 'BUILD_ID'), 'utf8').trim()} `));
    assert.deepEqual(run([SPEC]), [ROOT_PASS]);
  });
}
