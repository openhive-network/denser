import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

type HeaderEntry = { key: string; value: string };
const {
  BASELINE_SECURITY_HEADERS,
  HB_AUTH_WORKER_CSP_HEADER
}: { BASELINE_SECURITY_HEADERS: HeaderEntry[]; HB_AUTH_WORKER_CSP_HEADER: HeaderEntry } =
  createRequire(import.meta.url)('./baseline-headers.js');

// The integration stack's caddy serves public/auth and public/smart-signer without Next in
// follow mode, with its own copies of these headers.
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
