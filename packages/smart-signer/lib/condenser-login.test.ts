import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const h = {
  methods: { keychain: true, wif: true } as Record<string, boolean>,
  signedWith: [] as string[],
  tabWifs: [] as string[],
  migrated: 0
};
Object.assign(globalThis, { condenserLoginHarness: h });

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.condenserLoginHarness;\n${source}`)}`;
const STUBS: Record<string, string> = {
  '@ui/config/public-vars': harness(
    'export const configuredHiveAuth = { enabled: true };' +
      ' export const configuredSignInMethods = { safeStorage: true, peakVault: false, metaMask: true, googleDrive: true,' +
      ' get keychain() { return h.methods.keychain; }, get wif() { return h.methods.wif; } };'
  ),
  '@smart-signer/types/common': harness(
    'export const LoginType = { keychain: "keychain", wif: "wif" }; export const KeyType = { posting: "posting" };'
  ),
  '@smart-signer/lib/signer/get-signer': harness(
    'export const getSigner = ({ loginType }) => { h.signedWith.push(loginType);' +
      ' return { pack: "", signTransaction: async () => "signature" }; };'
  ),
  '@smart-signer/lib/login-operation': harness('export const getOperationForLogin = async () => ({});'),
  '@smart-signer/lib/auth/login-challenge': harness('export const fetchLoginChallenge = async () => "challenge";'),
  '@transaction/lib/chain': harness(
    'export const getChain = async () => ({ createTransaction: async () => ({ pushOperation() {}, validate() {},' +
      ' addSignature() {}, toApi: () => "{}", sigDigest: "", transaction: {} }) });'
  ),
  '@smart-signer/lib/signer/signer-keychain': harness('export const hasCompatibleKeychain = () => true;'),
  '@smart-signer/lib/signer/tab-credentials': harness(
    'export const rememberTabWif = (username) => h.tabWifs.push(username); export const forgetTabCredentials = () => {};'
  ),
  '@smart-signer/lib/fetch-json': harness('export class FetchError extends Error {}'),
  '@hive/ui/lib/logging': harness(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop });'
  ),
  './condenser-migration': harness('export const markMigrated = () => { h.migrated += 1; };')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return { url: stub, shortCircuit: true };
    // Under node's type stripping the `@smart-signer/` alias does not resolve; each test loads its
    // own instance under the query of the condenser-login module that imports it
    if (specifier === '@smart-signer/lib/auth/known-login-type') {
      const query = context.parentURL ? new URL(context.parentURL).search : '';
      return { url: `${new URL('./auth/known-login-type.ts', import.meta.url).href}${query}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});

let instance = 0;

/** Signs in a Condenser user who has both Keychain and a stored posting key, on a deployment with `methods` */
async function loginWith(methods: { keychain: boolean; wif: boolean }) {
  h.methods = methods;
  const { loginCondenserUser } = await import(`./condenser-login.ts?deployment=${++instance}`);
  const signedIn: string[] = [];
  const cleanedUp: string[] = [];
  await loginCondenserUser(
    { username: 'alice', postingWif: '5Jposting', loginWithKeychain: true },
    async ({ loginType }: { loginType: string }) => signedIn.push(loginType),
    { cleanup: (username: string) => cleanedUp.push(username), logLabel: 'Condenser', migratedFlagKey: 'migrated' }
  );
  return { signedIn, cleanedUp };
}

describe('loginCondenserUser', () => {
  beforeEach(() => {
    h.signedWith = [];
    h.tabWifs = [];
    h.migrated = 0;
  });

  it('signs in with Keychain when both methods are on', async () => {
    const { signedIn } = await loginWith({ keychain: true, wif: true });

    assert.deepEqual(signedIn, ['keychain']);
    assert.deepEqual(h.tabWifs, []);
  });

  it('signs in with the posting key when Keychain is off', async () => {
    const { signedIn } = await loginWith({ keychain: false, wif: true });

    assert.deepEqual(h.signedWith, ['wif']);
    assert.deepEqual(signedIn, ['wif']);
  });

  it('signs in with Keychain, keeping no posting key, when WIF is off', async () => {
    const { signedIn } = await loginWith({ keychain: true, wif: false });

    assert.deepEqual(signedIn, ['keychain']);
    assert.deepEqual(h.tabWifs, []);
  });

  it('signs nothing and ends the migration when both are off', async () => {
    const { signedIn, cleanedUp } = await loginWith({ keychain: false, wif: false });

    assert.deepEqual(h.signedWith, []);
    assert.deepEqual(signedIn, []);
    assert.deepEqual(h.tabWifs, []);
    assert.deepEqual(cleanedUp, ['alice']);
    assert.equal(h.migrated, 1);
  });
});
