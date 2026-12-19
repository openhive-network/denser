import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const h = {
  methods: { keychain: true, wif: true } as Record<string, boolean>,
  keychainInstalled: true,
  fetchChallenge: async () => 'challenge',
  signTransaction: async () => 'signature',
  signedWith: [] as string[],
  tabWifs: new Map<string, string>(),
  remembered: [] as string[]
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
  '@smart-signer/lib/signer/signer-wif': harness(
    'export class SignerWif { pack = ""; signTransaction() { return h.signTransaction(); }' +
      ' async rememberKey(keyType, wif, rememberKey) { h.remembered.push(`${keyType}:${wif}:${rememberKey}`); } }'
  ),
  '@smart-signer/lib/signer/get-signer': harness(
    'import { SignerWif } from "@smart-signer/lib/signer/signer-wif";' +
      ' export const getSigner = ({ loginType }) => { h.signedWith.push(loginType);' +
      ' return loginType === "wif" ? new SignerWif() : { pack: "", signTransaction: () => h.signTransaction() }; };'
  ),
  '@smart-signer/lib/login-operation': harness('export const getOperationForLogin = async () => ({});'),
  '@smart-signer/lib/auth/login-challenge': harness('export const fetchLoginChallenge = () => h.fetchChallenge();'),
  '@transaction/lib/chain': harness(
    'export const getChain = async () => ({ createTransaction: async () => ({ pushOperation() {}, validate() {},' +
      ' addSignature() {}, toApi: () => "{}", sigDigest: "", transaction: {} }) });'
  ),
  '@smart-signer/lib/signer/keychain-presence': harness('export const hasCompatibleKeychain = () => h.keychainInstalled;'),
  '@smart-signer/lib/signer/tab-credentials': harness(
    'export const rememberTabWif = (username, keyTypes, wif) => { for (const keyType of keyTypes) h.tabWifs.set(`${username}@${keyType}`, wif); };' +
      ' export const forgetTabCredentials = (username) => { for (const entry of [...h.tabWifs.keys()])' +
      ' if (entry.startsWith(`${username}@`)) h.tabWifs.delete(entry); };'
  ),
  '@hive/ui/lib/logging': harness(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop });'
  )
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return { url: stub, shortCircuit: true };
    // Under node's type stripping the `@smart-signer/` alias does not resolve; each test loads its
    // own instance under the query of the condenser-login-type module that imports it
    if (specifier === '@smart-signer/lib/auth/known-login-type') {
      const query = context.parentURL ? new URL(context.parentURL).search : '';
      return { url: `${new URL('./auth/known-login-type.ts', import.meta.url).href}${query}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});

const { loginCondenserUser } = await import('./condenser-login.ts');

let instance = 0;

/**
 * The method a Condenser user who has Keychain and, unless `postingWif` says 'none', a stored posting
 * key signs in with, on a deployment with `methods`
 */
async function chooseWith(methods: { keychain: boolean; wif: boolean }, keychainInstalled = true, postingWif = '5Jposting') {
  h.methods = methods;
  h.keychainInstalled = keychainInstalled;
  const { chooseCondenserLoginType } = await import(`./condenser-login-type.ts?deployment=${++instance}`);
  return chooseCondenserLoginType({ username: 'alice', postingWif, loginWithKeychain: true });
}

const ALICE = { username: 'alice', postingWif: '5Jposting', loginWithKeychain: false };

/** Signs alice in with her Condenser posting key, keeping it as `rememberKey` says; the sign-ins sent and the error */
async function loginWithKey(rememberKey: '' | 'tab' | 'device', signIn = async () => {}) {
  const signedIn: string[] = [];
  let failure: unknown;
  try {
    await loginCondenserUser(ALICE, 'wif', rememberKey, async ({ loginType }: { loginType: string }) => {
      await signIn();
      signedIn.push(loginType);
    });
  } catch (error) {
    failure = error;
  }
  return { signedIn, failure };
}

beforeEach(() => {
  h.fetchChallenge = async () => 'challenge';
  h.signTransaction = async () => 'signature';
  h.keychainInstalled = true;
  h.signedWith = [];
  h.tabWifs.clear();
  h.remembered = [];
});

describe('chooseCondenserLoginType', () => {
  it('picks Keychain when both methods are on', async () => {
    assert.equal(await chooseWith({ keychain: true, wif: true }), 'keychain');
  });

  it('picks the posting key when Keychain is off or not installed', async () => {
    assert.equal(await chooseWith({ keychain: false, wif: true }), 'wif');
    assert.equal(await chooseWith({ keychain: true, wif: true }, false), 'wif');
  });

  it('picks Keychain when WIF is off', async () => {
    assert.equal(await chooseWith({ keychain: true, wif: false }), 'keychain');
  });

  it('picks nothing when both are off', async () => {
    assert.equal(await chooseWith({ keychain: false, wif: false }), null);
  });

  it('picks Keychain for a login without a posting key before Keychain defined itself', async () => {
    assert.equal(await chooseWith({ keychain: true, wif: true }, false, 'none'), 'keychain');
    assert.equal(await chooseWith({ keychain: false, wif: true }, false, 'none'), null);
  });
});

describe('loginCondenserUser', () => {
  it('signs in with the posting key and keeps it as chosen', async () => {
    const { signedIn, failure } = await loginWithKey('device');

    assert.equal(failure, undefined);
    assert.deepEqual(signedIn, ['wif']);
    assert.deepEqual(h.remembered, ['posting:5Jposting:device']);
  });

  it('keeps the posting key in the tab when asked to', async () => {
    const { signedIn, failure } = await loginWithKey('tab');

    assert.equal(failure, undefined);
    assert.deepEqual(signedIn, ['wif']);
    assert.deepEqual(h.remembered, ['posting:5Jposting:tab']);
    assert.deepEqual([...h.tabWifs], [['alice@posting', '5Jposting']]);
  });

  it('keeps no posting key after the sign-in when none of the remember choices was taken', async () => {
    const { signedIn } = await loginWithKey('');

    assert.deepEqual(signedIn, ['wif']);
    assert.deepEqual(h.remembered, []);
    assert.equal(h.tabWifs.size, 0);
  });

  it('signs in by Keychain, keeping no key', async () => {
    const signedIn: string[] = [];
    await loginCondenserUser({ ...ALICE, loginWithKeychain: true }, 'keychain', '', async ({ loginType }: { loginType: string }) => {
      signedIn.push(loginType);
    });

    assert.deepEqual(signedIn, ['keychain']);
    assert.deepEqual(h.signedWith, ['keychain']);
    assert.equal(h.tabWifs.size, 0);
  });

  it('fails without asking anything when Keychain is not here at the sign-in', async () => {
    h.keychainInstalled = false;
    const signedIn: string[] = [];

    await assert.rejects(
      loginCondenserUser({ ...ALICE, loginWithKeychain: true }, 'keychain', '', async ({ loginType }: { loginType: string }) => {
        signedIn.push(loginType);
      })
    );
    assert.deepEqual(h.signedWith, []);
    assert.deepEqual(signedIn, []);
  });

  it('fails without signing when the login challenge cannot be fetched, keeping no key', async () => {
    const unavailable = new Error('503 Service Unavailable');
    h.fetchChallenge = async () => {
      throw unavailable;
    };

    const { signedIn, failure } = await loginWithKey('tab');

    assert.equal(failure, unavailable);
    assert.deepEqual(h.signedWith, []);
    assert.deepEqual(signedIn, []);
    assert.deepEqual(h.remembered, []);
    assert.equal(h.tabWifs.size, 0);
  });

  it('fails on a network error of the sign-in, keeping no key', async () => {
    const { signedIn, failure } = await loginWithKey('tab', async () => {
      throw new TypeError('Failed to fetch');
    });

    assert.ok(failure instanceof TypeError);
    assert.deepEqual(signedIn, []);
    assert.deepEqual(h.remembered, []);
    assert.equal(h.tabWifs.size, 0);
  });

  it('fails without signing in when the posting key is wrong, keeping no key', async () => {
    const wrongKey = new Error('Missing authority');
    h.signTransaction = async () => {
      throw wrongKey;
    };

    const { signedIn, failure } = await loginWithKey('device');

    assert.equal(failure, wrongKey);
    assert.deepEqual(signedIn, []);
    assert.deepEqual(h.remembered, []);
    assert.equal(h.tabWifs.size, 0);
  });
});
