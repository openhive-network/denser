import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const REAL: Record<string, string> = {
  '@ui/lib/account-name-rules': new URL('../../ui/lib/account-name-rules.ts', import.meta.url).href,
  '@ui/lib/log-fields': new URL('../../ui/lib/log-fields.ts', import.meta.url).href,
  // Node's type stripping loads no enum
  '@smart-signer/types/common': "data:text/javascript,export const LoginType = { keychain: 'keychain' };"
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = REAL[specifier];
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  }
});

const { logLogoutEvent, logSwitchEvent } = await import('./event-logging.ts');

const UID = '0b6f2c1e-6a53-4c8e-9d2f-3f1f6f0e7a11';

describe('the LOGOUT line', () => {
  let lines: string[] = [];
  beforeEach(() => {
    lines = [];
    mock.method(console, 'log', (line: unknown) => lines.push(String(line)));
  });
  afterEach(() => mock.restoreAll());

  it('prints an IPv4, IPv6 or IPv4-mapped address and a UUID as they are', () => {
    for (const ip of ['203.0.113.7', '2001:db8::7', '::ffff:10.0.0.1']) {
      lines = [];
      logLogoutEvent(ip, 'alice', 'keychain', UID);
      assert.deepEqual(lines, [`ip=${ip} account=alice login_type=keychain uuid=${UID} LOGOUT`]);
    }
  });

  it('prints placeholders for a missing or forged address and session id', () => {
    const placeholders = 'ip=unknown account=alice login_type=keychain uuid=n/a LOGOUT';
    logLogoutEvent(undefined, 'alice', 'keychain', undefined);
    logLogoutEvent('10.0.0.1 account=bob', 'alice', 'keychain', `${UID}\nip=10.0.0.1 account=bob LOGIN`);
    assert.deepEqual(lines, [placeholders, placeholders]);
  });
});

describe('the SWITCH line', () => {
  afterEach(() => mock.restoreAll());

  it('names the account switched to and the one before it', () => {
    const lines: string[] = [];
    mock.method(console, 'log', (line: unknown) => lines.push(String(line)));
    logSwitchEvent('203.0.113.7', 'bob', 'hbauth', UID, 'alice');
    assert.deepEqual(lines, [`ip=203.0.113.7 account=bob login_type=hbauth uuid=${UID} from=alice SWITCH`]);
  });
});
