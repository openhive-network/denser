import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix } from 'node:path';

const require = createRequire(import.meta.url);
type HeaderEntry = { key: string; value: string };
const {
  BASELINE_SECURITY_HEADERS,
  BUNDLED_WORKER_CSP_HEADER,
  BUNDLED_WORKER_SCRIPT_SOURCE,
  HB_AUTH_WORKER_CSP_HEADER
}: {
  BASELINE_SECURITY_HEADERS: HeaderEntry[];
  BUNDLED_WORKER_CSP_HEADER: HeaderEntry;
  BUNDLED_WORKER_SCRIPT_SOURCE: string;
  HB_AUTH_WORKER_CSP_HEADER: HeaderEntry;
} = require('./baseline-headers.js');
const { pathToRegexp }: { pathToRegexp: (source: string, keys: unknown[], options: object) => RegExp } =
  require('next/dist/compiled/path-to-regexp');

// The integration stack's caddy serves public/auth, public/smart-signer and /_next/static
// without Next in follow mode, with its own copies of these headers.
const caddyfile = readFileSync(
  new URL('../../stack/integration/caddy/Caddyfile.static.releases', import.meta.url),
  'utf8'
);

/** The header fields of each `header @<matcher> { ... }` block, by matcher. */
const headerBlocks = (source: string): Map<string, Map<string, string>> => {
  const blocks = new Map<string, Map<string, string>>();
  let current: Map<string, string> | undefined;
  for (const line of source.split('\n').map((l) => l.trim())) {
    const opening = /^header @(\w+) \{$/.exec(line);
    if (opening) {
      current = new Map();
      blocks.set(opening[1], current);
    } else if (line === '}') {
      current = undefined;
    } else if (current) {
      const field = /^(\S+) (?:"(.*)"|(\S+))$/.exec(line);
      if (field) current.set(field[1], field[2] ?? field[3]);
    }
  }
  return blocks;
};

const baseline = Object.fromEntries(BASELINE_SECURITY_HEADERS.map(({ key, value }) => [key, value]));

test('caddy sends the baseline CSP and X-Frame-Options on the auth and smart-signer files', () => {
  const blocks = headerBlocks(caddyfile);
  for (const matcher of ['notWorker', 'published']) {
    const fields = blocks.get(matcher);
    assert.ok(fields, `no header @${matcher} block`);
    assert.equal(fields.get('Content-Security-Policy'), baseline['Content-Security-Policy'], matcher);
    assert.equal(fields.get('X-Frame-Options'), baseline['X-Frame-Options'], matcher);
  }
});

test("caddy sends hb-auth's worker CSP on the worker scripts", () => {
  const fields = headerBlocks(caddyfile).get('worker');
  assert.ok(fields, 'no header @worker block');
  assert.equal(fields.get(HB_AUTH_WORKER_CSP_HEADER.key), HB_AUTH_WORKER_CSP_HEADER.value);
  assert.equal(fields.get('X-Frame-Options'), baseline['X-Frame-Options']);
});

test('caddy matches the worker scripts by the names next.config.js gives them the worker CSP for', () => {
  for (const app of ['blog', 'wallet']) {
    const config = readFileSync(new URL(`../../apps/${app}/next.config.js`, import.meta.url), 'utf8');
    assert.ok(config.includes("source: '/auth/:file(worker\\\\.js|releasable-worker\\\\.js)'"), app);
  }
  assert.match(caddyfile, /@worker \{\s*file\s*path \/worker\.js \/releasable-worker\.js\s*\}/);
  assert.match(caddyfile, /@notWorker \{\s*file\s*not path \/worker\.js \/releasable-worker\.js\s*\}/);
});

const WORKER_SCRIPTS = ['turbopack-worker-1hrsqshz0gfey.js', 'turbopack-worker-0~a_b.c-d.js'];
const OTHER_CHUNKS = [
  '1hrsqshz0gfey.js',
  'turbopack-1hrsqshz0gfey.js',
  'x-turbopack-worker-1hrsqshz0gfey.js',
  'turbopack-worker-1hrsqshz0gfey.js.map',
  'turbopack-worker-1hrsqshz0gfey.css',
  'turbopack-worker-dir/page.js',
  'dir/turbopack-worker-1hrsqshz0gfey.js'
];

test('the blog gives the bundled-worker CSP by path alone, to the worker scripts and no other chunk', async () => {
  type HeadersRule = { source: string; has?: unknown; missing?: unknown; headers: HeaderEntry[] };
  const config: { headers: () => Promise<HeadersRule[]> } = require('../../apps/blog/next.config.js');
  const rules = await config.headers();
  assert.deepEqual(
    rules.filter(({ has, missing }) => has || missing),
    [],
    'a rule conditional on the request'
  );
  // A later rule for the same key wins, as in Next.
  const cspOf = (path: string) =>
    rules
      .filter(({ source }) => pathToRegexp(source, [], { strict: true, sensitive: false }).test(path))
      .flatMap(({ headers }) => headers)
      .findLast(({ key }) => key === 'Content-Security-Policy')?.value;

  for (const name of WORKER_SCRIPTS) {
    assert.equal(cspOf(`/_next/static/chunks/${name}`), BUNDLED_WORKER_CSP_HEADER.value, name);
  }
  for (const name of OTHER_CHUNKS) {
    assert.equal(cspOf(`/_next/static/chunks/${name}`), baseline['Content-Security-Policy'], name);
  }
});

test('caddy sends the bundled-worker CSP on the worker scripts, by the names next.config.js matches', () => {
  const fields = headerBlocks(caddyfile).get('bundledWorker');
  assert.ok(fields, 'no header @bundledWorker block');
  assert.equal(fields.get(BUNDLED_WORKER_CSP_HEADER.key), BUNDLED_WORKER_CSP_HEADER.value);
  assert.equal(fields.get('X-Frame-Options'), baseline['X-Frame-Options']);

  // Exactly these two conditions, in the /_next/static block, whose handle_path strips that prefix.
  const glob =
    /handle_path \/\{args\[0\]\}\/_next\/static\/\* \{(?:(?!handle_path)[^])*?@bundledWorker \{\s*file\s*path (\S+)\s*\}/.exec(
      caddyfile
    )?.[1];
  assert.ok(glob, 'no @bundledWorker matcher by file and path');
  const nextRule = pathToRegexp(BUNDLED_WORKER_SCRIPT_SOURCE, [], { strict: true, sensitive: false });
  for (const name of [...WORKER_SCRIPTS, ...OTHER_CHUNKS]) {
    // caddy's `*` inside a path matches within one segment, as posix matchesGlob's does
    const matchedByCaddy = posix.matchesGlob(`/chunks/${name}`, glob);
    assert.equal(matchedByCaddy, nextRule.test(`/_next/static/chunks/${name}`), name);
  }
});
