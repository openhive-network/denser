import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { User } from '@smart-signer/types/common';

interface Harness {
  /** What the API node answers for an account */
  readAccount: (name: string) => unknown;
  logged: unknown[];
}
const harness: Harness = { readAccount: () => undefined, logged: [] };
Object.assign(globalThis, { signInKeyTestHarness: harness });

const stub = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.signInKeyTestHarness;\n${source}`)}`;
const MODULES: Record<string, string> = {
  '@transaction/lib/hive-api': stub('export const getAccount = async (name) => h.readAccount(name);'),
  '@hive/ui/lib/logging': stub('export const getLogger = () => ({ error: (...args) => { h.logged.push(args); } });'),
  '@transaction/lib/describe-error': new URL('../../../transaction/lib/describe-error.ts', import.meta.url).href,
  '@smart-signer/lib/validators/key-role': new URL('../validators/key-role.ts', import.meta.url).href
};

// Under node's type stripping the aliases do not resolve
registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = MODULES[specifier];
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  }
});

const { isSignInKeyCurrent } = await import('./sign-in-key.ts');

const authority = (...keys: string[]) => ({
  weight_threshold: 1,
  account_auths: [],
  key_auths: keys.map((key) => [key, 1])
});
const ALICE = {
  name: 'alice',
  owner: authority('STM-owner'),
  active: authority('STM-active'),
  posting: authority('STM-posting', 'STM-posting-2')
};

/** Whether the session of alice, signed in with `signInPublicKey` as her `keyType` key, still holds her key */
const check = (signInPublicKey: string | undefined, keyType = 'posting') =>
  // The enum KeyType cannot load under type stripping
  isSignInKeyCurrent({ username: 'alice', keyType: keyType as User['keyType'], signInPublicKey });

beforeEach(() => {
  harness.readAccount = () => ALICE;
  harness.logged = [];
});

describe('isSignInKeyCurrent', () => {
  it('holds for a key that still signs as the key type signed in with', async () => {
    assert.equal(await check('STM-posting'), true);
    assert.equal(await check('STM-posting-2'), true);
    assert.equal(await check('STM-active', 'active'), true);
    assert.equal(await check('STM-owner', 'active'), true);
  });

  it('ends once the account changed the key, or moved it to a role that does not sign as that type', async () => {
    assert.equal(await check('STM-old-posting'), false);
    assert.equal(await check('STM-active', 'posting'), false);
    assert.equal(await check('STM-posting', 'active'), false);
  });

  it('does not hold for a session that knows no key of the account, without asking a node', async () => {
    harness.readAccount = () => assert.fail('asked a node');
    assert.equal(await check(undefined), false);
    assert.deepEqual(harness.logged, []);
  });

  it('does not hold when no node gives the account, and logs a failed read', async () => {
    harness.readAccount = () => undefined;
    assert.equal(await check('STM-posting'), false);
    assert.deepEqual(harness.logged, []);
    harness.readAccount = () => Promise.reject(new Error('Request timed out'));
    assert.equal(await check('STM-posting'), false);
    assert.equal(harness.logged.length, 1);
  });
});
