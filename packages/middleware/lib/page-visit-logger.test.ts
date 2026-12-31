import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { NextRequest } from 'next/server.js';

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

const PASSWORD = 'page-visit-test-cookie-password-not-a-secret-0000';
const SMART_SIGNER_SESSION = new URL('../../smart-signer/lib/session.ts', import.meta.url).href;

// Under node's type stripping the aliases do not resolve, nor does a path without its extension
const MODULES: Record<string, string> = {
  '@ui/lib/logging': moduleUrl('export const getLogger = () => ({ debug: (...args) => { throw args[1]; } });'),
  '@ui/lib/log-fields': new URL('../../ui/lib/log-fields.ts', import.meta.url).href,
  '@smart-signer/lib/session-user': new URL('../../smart-signer/lib/session-user.ts', import.meta.url).href,
  '@smart-signer/lib/session': SMART_SIGNER_SESSION,
  './common-utils': new URL('./common-utils.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    // A dependency of smart-signer, not of this package
    if (specifier === 'iron-session') return nextResolve(specifier, { ...context, parentURL: SMART_SIGNER_SESSION });
    const url = MODULES[specifier];
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  }
});

process.env.REACT_APP_APP_NAME = 'blog';
process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD = PASSWORD;
const { sealData } = await import('iron-session');
const { logPageVisit } = await import('./page-visit-logger.ts');

const seal = (username: string, password = PASSWORD) =>
  sealData({ user: { isLoggedIn: true, username, loginType: 'keychain' } }, { password });

const UID = '0b6f2c1e-6a53-4c8e-9d2f-3f1f6f0e7a11';
const IP = '203.0.113.7';

describe('the page-visit line', () => {
  let lines: string[] = [];
  beforeEach(() => {
    lines = [];
    mock.method(console, 'log', (line: unknown) => lines.push(String(line)));
  });
  afterEach(() => mock.restoreAll());

  async function visit({ path = '/@alice', ip = IP, cookie = `session_uid=${UID}` } = {}): Promise<string[]> {
    lines = [];
    const request = new NextRequest(`http://localhost${path}`, { headers: { 'x-forwarded-for': ip, cookie } });
    await logPageVisit(request, request.nextUrl.pathname);
    return lines;
  }

  it('prints the first forwarded address and a UUID as they are', async () => {
    for (const ip of [IP, '2001:db8::7', '::ffff:10.0.0.1']) {
      assert.deepEqual(await visit({ ip: `${ip}, 10.0.0.2` }), [`ip=${ip} account=n/a login_type=n/a uuid=${UID} /@alice`]);
    }
  });

  it('prints placeholders for a forged or missing address and session id', async () => {
    const placeholders = ['ip=unknown account=n/a login_type=n/a uuid=n/a /@alice'];
    const forged = `${UID}%0Aip=10.0.0.1 account=bob login_type=wif uuid=${UID} LOGIN`;
    assert.deepEqual(await visit({ ip: '10.0.0.1 account=bob', cookie: `session_uid=${forged}` }), placeholders);
    assert.deepEqual(await visit({ ip: '', cookie: 'session_uid=x%20account=bob' }), placeholders);
    assert.deepEqual(await visit({ ip: '', cookie: '' }), placeholders);
  });

  it('keeps a line break in the path percent-encoded', async () => {
    const [line, ...others] = await visit({ path: '/@alice%0Aip=10.0.0.1%20LOGIN' });
    assert.equal(line, `ip=${IP} account=n/a login_type=n/a uuid=${UID} /@alice%0Aip=10.0.0.1%20LOGIN`);
    assert.deepEqual(others, []);
  });

  it('names the account of the server session, whatever account_info says', async () => {
    const cookie = `session_uid=${UID}; blog_session=${await seal('alice')}; account_info=bob%3Ahbauth`;
    assert.deepEqual(await visit({ cookie }), [`ip=${IP} account=alice login_type=keychain uuid=${UID} /@alice`]);
  });

  it('takes no account from a cookie the server did not seal', async () => {
    const none = [`ip=${IP} account=n/a login_type=n/a uuid=${UID} /@alice`];
    assert.deepEqual(await visit({ cookie: `session_uid=${UID}; account_info=bob%3Ahbauth` }), none);
    const foreign = await seal('bob', 'another-cookie-password-not-a-secret-00000000');
    for (const text of ['any text', 'Fe26.2*1*aa*bb*cc*dd*ee*ff~2', 'Fe26.2*1**********~2', '%', '~2', foreign]) {
      assert.deepEqual(await visit({ cookie: `session_uid=${UID}; blog_session=${text}` }), none, text);
    }
  });
});
