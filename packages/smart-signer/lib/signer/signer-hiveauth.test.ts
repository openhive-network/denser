import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const h = { whileApproving: () => {}, stored: [] as string[] };
Object.assign(globalThis, { hiveAuthSignerHarness: h });

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.hiveAuthSignerHarness;\n${source}`)}`;
// Under node's type stripping the aliases do not resolve, and type-only names do not load
const MODULES: Record<string, string> = {
  '@smart-signer/lib/signer/signer': harness(
    'export let BroadcastingSigner, SignChallenge, SignTransaction, SignerOptions;' +
      ' export class Signer { constructor(options) { this.username = options.username; this.keyType = options.keyType; } }'
  ),
  '@smart-signer/lib/storage-mixin': harness('export const StorageMixin = (Base) => Base;'),
  '@hiveio/wax': harness('export const TTransactionPackType = { LEGACY: 1 };'),
  '@transaction/lib/chain': harness('export const getChain = async () => ({});'),
  '@transaction/lib/missing-authority': harness('export class MissingAuthorityError extends Error {}'),
  '@smart-signer/components/hiveauth-dialog': harness('export const HiveAuthDialogModalPromise = async () => {};'),
  '@smart-signer/lib/hiveauth/hiveauth-error': harness('export class HiveAuthError extends Error {}'),
  '@smart-signer/lib/hiveauth/prompt': harness(
    'export class HiveAuthPrompt { showAuthUri() {} showApprove() {} close() {} fail() {} }'
  ),
  '@smart-signer/lib/hiveauth/relay': harness(
    'export const getHiveAuthChannel = () => ({ async authenticate(username) { await Promise.resolve(); h.whileApproving();' +
      ' return { signature: "signature", session: { username } }; } });'
  ),
  '@smart-signer/lib/hiveauth/session': harness(
    'export const clearHiveAuthSession = () => {}; export const readHiveAuthSession = () => null;' +
      ' export const writeHiveAuthSession = (_storage, { username }) => h.stored.push(username);'
  ),
  '@hive/ui/lib/logging': harness('const noop = () => {}; export const getLogger = () => ({ error: noop, info: noop });'),
  '@smart-signer/lib/signer/tab-credentials': new URL('./tab-credentials.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { SignerHiveauth } = await import('./signer-hiveauth.ts');
const { forgetAllTabCredentials } = await import('./tab-credentials.ts');

const signIn = () => new SignerHiveauth({ username: 'alice', keyType: 'posting' } as never).signIn('challenge');

describe('the HiveAuth session approved in the wallet app', () => {
  beforeEach(() => {
    h.stored = [];
    h.whileApproving = () => {};
  });

  it('is kept', async () => {
    assert.equal(await signIn(), 'signature');
    assert.deepEqual(h.stored, ['alice']);
  });

  it('is not kept when the user signed out before approving it', async () => {
    h.whileApproving = forgetAllTabCredentials;
    assert.equal(await signIn(), 'signature');
    assert.deepEqual(h.stored, []);
  });
});
