import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { NextRequest } from 'next/server.js';

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

// Under node's type stripping the aliases do not resolve, nor does a path without its extension.
// No entry for smart-signer: the middleware must not import it at run time.
const MODULES: Record<string, string> = {
  '@ui/lib/logging': moduleUrl('export const getLogger = () => ({ debug: (...args) => { throw args[1]; } });'),
  '@ui/lib/log-fields': new URL('../../ui/lib/log-fields.ts', import.meta.url).href,
  './common-utils': new URL('./common-utils.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = MODULES[specifier];
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  }
});

const { logPageVisit } = await import('./page-visit-logger.ts');

// Type stripping loads no enum, so its module is transformed here
const loginTypesSource = readFileSync(new URL('../../smart-signer/types/common.ts', import.meta.url), 'utf8');
const { LoginType } = await import(moduleUrl(stripTypeScriptTypes(loginTypesSource, { mode: 'transform' })));

const UID = '0b6f2c1e-6a53-4c8e-9d2f-3f1f6f0e7a11';
const IP = '203.0.113.7';

describe('the page-visit line', () => {
  let lines: string[] = [];
  beforeEach(() => {
    lines = [];
    mock.method(console, 'log', (line: unknown) => lines.push(String(line)));
  });
  afterEach(() => mock.restoreAll());

  function visit({ path = '/@alice', ip = IP, cookie = `session_uid=${UID}` } = {}): string[] {
    lines = [];
    const request = new NextRequest(`http://localhost${path}`, { headers: { 'x-forwarded-for': ip, cookie } });
    logPageVisit(request, request.nextUrl.pathname);
    return lines;
  }

  it('prints the first forwarded address and a UUID as they are', () => {
    for (const ip of [IP, '2001:db8::7', '::ffff:10.0.0.1']) {
      assert.deepEqual(visit({ ip: `${ip}, 10.0.0.2` }), [`ip=${ip} account=n/a login_type=n/a uuid=${UID} /@alice`]);
    }
  });

  it('prints placeholders for a forged or missing address and session id', () => {
    const placeholders = ['ip=unknown account=n/a login_type=n/a uuid=n/a /@alice'];
    const forged = `${UID}%0Aip=10.0.0.1 account=bob login_type=wif uuid=${UID} LOGIN`;
    assert.deepEqual(visit({ ip: '10.0.0.1 account=bob', cookie: `session_uid=${forged}` }), placeholders);
    assert.deepEqual(visit({ ip: '', cookie: 'session_uid=x%20account=bob' }), placeholders);
    assert.deepEqual(visit({ ip: '', cookie: '' }), placeholders);
  });

  it('keeps a line break in the path percent-encoded', () => {
    const [line, ...others] = visit({ path: '/@alice%0Aip=10.0.0.1%20LOGIN' });
    assert.equal(line, `ip=${IP} account=n/a login_type=n/a uuid=${UID} /@alice%0Aip=10.0.0.1%20LOGIN`);
    assert.deepEqual(others, []);
  });

  it('names the account and login type for every LoginType', () => {
    const loginTypes: string[] = Object.values(LoginType);
    assert.ok(loginTypes.includes('passkey'));
    for (const loginType of loginTypes) {
      assert.deepEqual(visit({ cookie: `session_uid=${UID}; account_info=alice%3A${loginType}` }), [
        `ip=${IP} account=alice login_type=${loginType} uuid=${UID} /@alice`
      ]);
    }
  });

  it('names no account for a login type that is not one, or a forged account', () => {
    for (const accountInfo of ['alice:hivesigner', 'alice:constructor', 'alice:wif%0Ax', 'alice%0Ax:wif', 'alice']) {
      assert.deepEqual(visit({ cookie: `session_uid=${UID}; account_info=${accountInfo}` }), [
        `ip=${IP} account=n/a login_type=n/a uuid=${UID} /@alice`
      ]);
    }
  });
});
