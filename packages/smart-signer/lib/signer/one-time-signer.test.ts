import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { AccountAuthorities } from '../validators/key-role.ts';

/** The chain's accounts, read by the key check, and the keys that signed */
const h = {
  accounts: {} as Record<string, AccountAuthorities & { name: string }>,
  signedWith: [] as string[]
};
Object.assign(globalThis, { oneTimeSignerHarness: h });

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.oneTimeSignerHarness;\n${source}`)}`;
const file = (path: string) => new URL(path, import.meta.url).href;
// Under node's type stripping the aliases do not resolve, and enums do not load
const MODULES: Record<string, string> = {
  '@hiveio/wax': harness('export const TTransactionPackType = { HF_26: "hf26", LEGACY: "legacy" };'),
  '@hive/ui/lib/logging': harness(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop, debug: noop });'
  ),
  // As wax: a builder recovers the keys of the signatures added to it, over the HF26 serialization here
  '@transaction/lib/chain': harness(`
    export const getChain = async () => ({
      createTransactionFromProto: ({ digest, requires }) => {
        const signatures = [];
        const of = (role) => new Set(requires[role] ?? []);
        return {
          sigDigest: digest,
          requiredAuthorities: { owner: of('owner'), active: of('active'), posting: of('posting') },
          addSignature: (signature) => signatures.push(signature),
          get signatureKeys() { return signatures.map((signature) => 'PUB(' + signature.split('|')[1] + ')'); }
        };
      }
    });
    const find_accounts = async ({ accounts }) => ({ accounts: accounts.flatMap((name) => h.accounts[name] ?? []) });
    export const getReadChain = () => ({ api: { database_api: { find_accounts } } });
  `),
  '@smart-signer/lib/ephemeral-beekeeper': harness(
    'export const signDigestWithWif = async (digest, wif) => { h.signedWith.push(wif); return digest + "|" + wif; };'
  ),
  '@smart-signer/lib/signer/verify-authority': file('./verify-authority.ts'),
  '@smart-signer/lib/signer/signature-authority': file('./signature-authority.ts'),
  '@smart-signer/lib/validators/key-role': file('../validators/key-role.ts'),
  '@smart-signer/lib/auth-failure': file('../auth-failure.ts'),
  '@smart-signer/lib/wrong-safe-storage-password': file('../wrong-safe-storage-password.ts')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { oneTimeSigner } = await import('./one-time-signer.ts');

const roleKey = (role: string) => ({
  weight_threshold: 1,
  account_auths: [],
  key_auths: [[`PUB(${role}-wif)`, 1]] as [string, number][]
});

/** Signs an operation that needs alice's owner authority */
const sign = (wif: string, digest = 'digest') =>
  oneTimeSigner(wif).signTransaction({
    digest,
    transaction: { digest: 'digest', operations: [], requires: { owner: ['alice'] } }
  } as never);

beforeEach(() => {
  h.accounts = {
    alice: { name: 'alice', owner: roleKey('owner'), active: roleKey('active'), posting: roleKey('posting') }
  };
  h.signedWith = [];
});

describe('oneTimeSigner', () => {
  it('signs with the key it was given, over the serialization it names', async () => {
    assert.equal(await sign('owner-wif'), 'digest|owner-wif');
    assert.equal(oneTimeSigner('owner-wif').pack, 'hf26');
    assert.deepEqual(h.signedWith, ['owner-wif']);
  });

  it('refuses a key without the authority the operations need', async () => {
    for (const wif of ['active-wif', 'other-wif']) {
      await assert.rejects(sign(wif), { messageKey: 'auth_error.missing_authority' });
    }
  });

  it('signs nothing for a digest that is not the transaction\'s', async () => {
    await assert.rejects(sign('owner-wif', 'other-digest'), { message: 'Digests do not match' });
    assert.deepEqual(h.signedWith, []);
  });
});
