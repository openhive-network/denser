import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { PostLoginSchema } from '@smart-signer/lib/auth/utils';

interface Harness {
  /** The keys that signed the login transaction */
  signingKeys: () => string[];
  logged: unknown[];
}
const harness: Harness = { signingKeys: () => [], logged: [] };
Object.assign(globalThis, { strictLoginTestHarness: harness });

const stub = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.strictLoginTestHarness;\n${source}`)}`;
const MODULES: Record<string, string> = {
  '@transaction/lib/chain': stub(
    "export const getChain = async () => ({ createTransactionFromJson: () => ({ toBinaryForm: () => '7369676e6564' }) });"
  ),
  '@smart-signer/lib/signer/verify-authority': stub('export const signatureKeysOf = () => h.signingKeys();'),
  '@transaction/lib/hive-api': stub('export const getAccount = async () => undefined;'),
  '@ui/lib/logging': stub('export const getLogger = () => ({ error: (...args) => { h.logged.push(args); } });'),
  '@smart-signer/lib/validators/key-role': new URL('../validators/key-role.ts', import.meta.url).href
};

// Under node's type stripping the aliases do not resolve
registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = MODULES[specifier];
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  }
});

const { readLoginKeys } = await import('./strict-login.ts');

const authority = (...keys: string[]) => ({
  weight_threshold: 1,
  account_auths: [],
  key_auths: keys.map((key) => ({ 0: key, 1: 1 }))
});
const ALICE = { owner: authority('STM-owner'), active: authority('STM-active'), posting: authority('STM-posting') };

/** What the keys tell of a login of alice posted as `loginType`, with a transaction unless `txJSON` says otherwise */
const keysOf = (loginType: string, txJSON = '{}') =>
  // The enums of the schema cannot load under type stripping
  readLoginKeys({ username: 'alice', loginType, txJSON, pack: 'hf26' } as PostLoginSchema, ALICE);

beforeEach(() => {
  harness.signingKeys = () => ['STM-posting'];
  harness.logged = [];
});

describe('readLoginKeys', () => {
  it('names the own key that signed the transaction, whatever login type is posted with it', async () => {
    for (const loginType of ['keychain', 'hiveauth']) {
      assert.deepEqual(await keysOf(loginType), {
        strict: true,
        signInPublicKey: 'STM-posting',
        signingKeys: ['STM-posting'],
        signedTransaction: '7369676e6564'
      });
    }
  });

  it('is not strict for the key of another account, which it does not take for an own one', async () => {
    harness.signingKeys = () => ['STM-app'];
    const { strict, signInPublicKey, signingKeys } = await keysOf('keychain');
    assert.deepEqual({ strict, signInPublicKey, signingKeys }, { strict: false, signInPublicKey: undefined, signingKeys: ['STM-app'] });
  });

  it('knows no key of a login without a transaction, and logs nothing for it', async () => {
    assert.deepEqual(await keysOf('hiveauth', 'null'), { strict: false, signingKeys: [] });
    assert.deepEqual(harness.logged, []);
  });

  it('knows no key when the signing keys cannot be read, and logs it', async () => {
    harness.signingKeys = () => {
      throw new Error('no key recovers');
    };
    const { strict, signInPublicKey, signingKeys } = await keysOf('keychain');
    assert.deepEqual({ strict, signInPublicKey, signingKeys }, { strict: false, signInPublicKey: undefined, signingKeys: [] });
    assert.equal(harness.logged.length, 1);
  });
});
