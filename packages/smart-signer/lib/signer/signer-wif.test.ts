import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const h = { whileReadingAccount: () => {} };
Object.assign(globalThis, { wifSignerHarness: h });

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.wifSignerHarness;\n${source}`)}`;
const file = (path: string) => new URL(path, import.meta.url).href;
// Under node's type stripping the aliases do not resolve, and enums and type-only names do not load
const MODULES: Record<string, string> = {
  '@smart-signer/lib/signer/signer': harness('export let SignerOptions, SignTransaction;'),
  '@smart-signer/lib/signer/signer-hbauth': harness(
    'export class SignerHbauth { constructor(options) { this.username = options.username; this.keyType = options.keyType; } }'
  ),
  '@hiveio/wax': harness('export let THexString, transaction; export const TTransactionPackType = { HF_26: 1 };'),
  '@hiveio/hb-auth': harness('export let KeyAuthorityType;'),
  '@smart-signer/components/password-form': harness('export let PasswordFormOptions; export const PasswordFormMode = {};'),
  '@hive/ui/lib/logging': harness('const noop = () => {}; export const getLogger = () => ({ error: noop, info: noop });'),
  '@hive/ui/lib/user-cancelled': harness('export const isUserCancelled = () => false;'),
  '@hive/common-hiveio-packages': harness('export const getChain = async () => ({});'),
  '@smart-signer/lib/signer/verify-authority': harness('export const verifyAuthorityOrThrow = async () => {};'),
  '@smart-signer/lib/signer/key-protection-signals': harness(
    'export const notifyPlaintextKeyUsed = () => {}, requestSafeStorageSession = () => {};'
  ),
  '@smart-signer/lib/ephemeral-beekeeper': harness(
    'export const signDigestWithWif = async () => "", warmEphemeralBeekeeper = () => {};'
  ),
  '@transaction/lib/missing-authority': harness('export class MissingAuthorityError extends Error {}'),
  '@transaction/lib/signed-out': file('../../../transaction/lib/signed-out.ts'),
  '@smart-signer/types/common': harness('export const KeyType = { active: "active" };'),
  '@smart-signer/lib/auth/shared-key-types': harness(
    'export const findSharedKeyTypes = async () => { await Promise.resolve(); h.whileReadingAccount(); return ["active"]; };'
  ),
  '@smart-signer/lib/signer/safe-storage-keys': harness('export const notifySafeStorageKeysChanged = () => {};'),
  '@smart-signer/lib/signer/signed-in-check': harness(
    'export const askWhileSignedIn = () => {}, askWhileSignedInIfSo = () => {}, requireStillSignedInAs = () => {};'
  ),
  '@smart-signer/lib/signer/operation-summary': harness(
    'export let OperationSummary; export const summarizeOperations = () => ({});'
  ),
  '@smart-signer/lib/saved-login-name': file('../saved-login-name.ts'),
  '@smart-signer/lib/master-password': file('../master-password.ts'),
  '@smart-signer/lib/master-password-policy': file('../master-password-policy.ts'),
  '@smart-signer/lib/signer/pending-prompt': file('./pending-prompt.ts'),
  '@smart-signer/lib/signer/credential-storage': file('./credential-storage.ts'),
  '@smart-signer/lib/signer/tab-credentials': file('./tab-credentials.ts')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { SignerWif } = await import('./signer-wif.ts');
const { forgetAllTabCredentials, getTabWif, tabWifKeyTypes } = await import('./tab-credentials.ts');

const rememberKey = () =>
  new SignerWif({ username: 'alice', keyType: 'posting' } as never).rememberKey('posting', 'alice-wif', 'tab');

describe('SignerWif.rememberKey', () => {
  afterEach(() => {
    h.whileReadingAccount = () => {};
    forgetAllTabCredentials();
  });

  it('remembers the key as every key type it is the key of', async () => {
    await rememberKey();
    assert.deepEqual(tabWifKeyTypes('alice', 'posting'), ['posting', 'active']);
  });

  it('remembers nothing when the user signed out while the account was read', async () => {
    h.whileReadingAccount = forgetAllTabCredentials;
    await rememberKey();
    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(getTabWif('alice', 'active'), null);
  });
});
