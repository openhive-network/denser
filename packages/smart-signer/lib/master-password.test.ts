import { before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Under node's type stripping the aliases do not resolve: a chain the tests set through `chain.current`
const CHAIN_MODULE =
  'data:text/javascript,export const chain = { current: null }; export const getChain = async () => chain.current;';
const MODULES: Record<string, string> = {
  '@hive/common-hiveio-packages': CHAIN_MODULE,
  '@smart-signer/lib/master-password-policy': new URL('./master-password-policy.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { chain } = await import(CHAIN_MODULE);
const { takeMasterPassword, takesMasterPassword } = await import('./master-password-policy.ts');
const { isMasterPassword, typedKeyPlaceholder, typedPrivateKey } = await import('./master-password.ts');

const ACCOUNT = 'alice';
const MASTER_PASSWORD = 'P5MasterPasswordOfAlice';
const WIF = '5KeyOfAnything';

let derived: string[] = [];

/** A chain whose private keys start with '5', and whose derived keys tell what they were derived from */
beforeEach(() => {
  derived = [];
  chain.current = {
    calculatePublicKey: (wif: string) => {
      if (!wif.startsWith('5')) throw new Error('not a private key');
      return `STM${wif}`;
    },
    getPrivateKeyFromPassword: (account: string, role: string, password: string) => {
      derived.push(role);
      const wifPrivateKey = `5${account}/${role}/${password}`;
      return { wifPrivateKey, associatedPublicKey: `STM${wifPrivateKey}` };
    }
  };
});

const KEY_TYPES = ['posting', 'active', 'owner', 'memo'];

// First: an app that takes the master password takes it from then on
describe('an app that takes no master password', () => {
  it('derives nothing from the text of any field', async () => {
    assert.deepEqual(KEY_TYPES.filter(takesMasterPassword), []);
    assert.equal(typedKeyPlaceholder('active', 'key'), 'key');
    assert.equal(await typedPrivateKey(ACCOUNT, 'active', MASTER_PASSWORD), MASTER_PASSWORD);
    assert.deepEqual(derived, []);
  });
});

describe('an app that takes the master password', () => {
  before(takeMasterPassword);

  it('takes it for the active key alone, and its field says so', () => {
    assert.deepEqual(KEY_TYPES.filter(takesMasterPassword), ['active']);
    assert.equal(typedKeyPlaceholder('active', 'key'), 'login_form.active_key_or_master_password');
    assert.equal(typedKeyPlaceholder('posting', 'key'), 'key');
  });

  it('gives a private key back as it is', async () => {
    assert.equal(await typedPrivateKey(ACCOUNT, 'active', WIF), WIF);
    assert.deepEqual(derived, []);
  });

  it('gives the active key the master password derives, and derives no other', async () => {
    assert.equal(await typedPrivateKey(ACCOUNT, 'active', MASTER_PASSWORD), `5alice/active/${MASTER_PASSWORD}`);
    assert.deepEqual(derived, ['active']);
  });

  it('derives nothing where the posting key is asked for', async () => {
    assert.equal(await typedPrivateKey(ACCOUNT, 'posting', MASTER_PASSWORD), MASTER_PASSWORD);
    assert.deepEqual(derived, []);
  });
});

describe('isMasterPassword', () => {
  it('knows the password by the key entered next to it, whichever key that is', async () => {
    for (const keyType of ['posting', 'active']) {
      const wif = `5alice/${keyType}/${MASTER_PASSWORD}`;
      assert.equal(await isMasterPassword(ACCOUNT, keyType, wif, MASTER_PASSWORD), true);
      assert.equal(await isMasterPassword(ACCOUNT, keyType, wif, 'another password'), false);
      assert.equal(await isMasterPassword('bob', keyType, wif, MASTER_PASSWORD), false);
    }
  });

  it('knows the master password entered twice', async () => {
    assert.equal(await isMasterPassword(ACCOUNT, 'active', MASTER_PASSWORD, MASTER_PASSWORD), true);
    assert.equal(await isMasterPassword(ACCOUNT, 'active', MASTER_PASSWORD, 'another password'), false);
  });

  it('is false when no key can be read', async () => {
    assert.equal(await isMasterPassword(ACCOUNT, 'posting', 'no key', 'no key'), false);
    chain.current = null;
    assert.equal(await isMasterPassword(ACCOUNT, 'active', MASTER_PASSWORD, MASTER_PASSWORD), false);
  });
});
