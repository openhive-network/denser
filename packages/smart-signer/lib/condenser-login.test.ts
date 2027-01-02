import { beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const h = {
  methods: { keychain: true, wif: true } as Record<string, boolean>,
  keychainInstalled: true,
  fetchChallenge: async () => 'challenge',
  signTransaction: async () => 'signature',
  signedWith: [] as string[],
  tabWifs: new Map<string, string>()
};
const stored = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
  key: (index: number) => [...stored.keys()][index] ?? null,
  clear: () => stored.clear(),
  get length() {
    return stored.size;
  }
};
Object.assign(globalThis, { condenserLoginHarness: h, window: { localStorage } });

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
    'export const getSigner = ({ username, loginType, keyType }) => ({ pack: "", signTransaction: () => {' +
      ' h.signedWith.push(loginType === "wif" ? `wif ${h.tabWifs.get(`${username}@${keyType}`)}` : loginType); return h.signTransaction(); } });'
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
      ' export const getTabWif = (username, keyType) => h.tabWifs.get(`${username}@${keyType}`) ?? null;' +
      ' export const forgetTabWif = (username, keyType) => void h.tabWifs.delete(`${username}@${keyType}`);'
  ),
  '@hive/ui/lib/logging': harness(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop });'
  ),
  '@smart-signer/lib/auth-failure': new URL('./auth-failure.ts', import.meta.url).href,
  '@smart-signer/lib/wrong-safe-storage-password': new URL('./wrong-safe-storage-password.ts', import.meta.url).href,
  '@smart-signer/lib/auth/wallet-extension-answer': new URL('./auth/wallet-extension-answer.ts', import.meta.url).href,
  '@smart-signer/lib/signer/credential-storage': new URL('./signer/credential-storage.ts', import.meta.url).href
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
const { AuthFailureError } = await import('./auth-failure.ts');
const { WALLET_EXTENSION_ANSWER_TIMEOUT_MS, WalletExtensionTimeoutError } = await import('./auth/wallet-extension-answer.ts');
const { forgetStoredWifKeys, keptCondenserLogin, storeCondenserLogin } = await import('./signer/credential-storage.ts');

let instance = 0;

/**
 * The method a Condenser user who has Keychain and, unless `postingWif` is empty, a stored posting key
 * signs in with, on a deployment with `methods`
 */
async function chooseWith(methods: { keychain: boolean; wif: boolean }, keychainInstalled = true, postingWif = '5Jposting') {
  h.methods = methods;
  h.keychainInstalled = keychainInstalled;
  const { chooseCondenserLoginType } = await import(`./condenser-login-type.ts?deployment=${++instance}`);
  return chooseCondenserLoginType({ username: 'alice', postingWif, loginWithKeychain: true });
}

const ALICE = { username: 'alice', postingWif: '5Jposting', loginWithKeychain: false };

const ALICE_BY_KEYCHAIN = { username: 'alice', postingWif: '', loginWithKeychain: true };

const BOB = { username: 'bob', postingWif: '5Jbobs', loginWithKeychain: false };

/** How the signers refuse a key that is none of the account's */
const REFUSED_KEY = new AuthFailureError('The provided key does not have posting authority', 'auth_error.missing_authority');

/** Signs alice in with `login`, kept from Condenser; the sign-ins sent and the error */
async function signInWith(login: typeof ALICE, loginType: 'wif' | 'keychain', signIn = async () => {}) {
  storeCondenserLogin(localStorage, login);
  const signedIn: string[] = [];
  let failure: unknown;
  try {
    await loginCondenserUser(login, loginType, async (data: { loginType: string }) => {
      await signIn();
      signedIn.push(data.loginType);
    });
  } catch (error) {
    failure = error;
  }
  return { signedIn, failure };
}

const storedKeys = () => [...stored.keys()].sort();

/** The login stays kept as it was for another try, its key nowhere else */
function assertStillKept(login: typeof ALICE) {
  assert.deepEqual(keptCondenserLogin(localStorage), login);
  assert.deepEqual(storedKeys(), ['condenserLogin']);
  assert.equal(h.tabWifs.size, 0);
}

beforeEach(() => {
  h.fetchChallenge = async () => 'challenge';
  h.signTransaction = async () => 'signature';
  h.keychainInstalled = true;
  h.signedWith = [];
  h.tabWifs.clear();
  stored.clear();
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
    assert.equal(await chooseWith({ keychain: true, wif: true }, false, ''), 'keychain');
    assert.equal(await chooseWith({ keychain: false, wif: true }, false, ''), null);
  });
});

describe('loginCondenserUser', () => {
  it('signs in with the posting key, which stays saved for the session to sign with', async () => {
    const { signedIn, failure } = await signInWith(ALICE, 'wif');

    assert.equal(failure, undefined);
    assert.deepEqual(h.signedWith, ['wif 5Jposting']);
    assert.deepEqual(signedIn, ['wif']);
    assert.deepEqual(storedKeys(), ['wif.alice@posting']);
    assert.equal(stored.get('wif.alice@posting'), '"5Jposting"');
    assert.equal(h.tabWifs.size, 0);
  });

  it('brings back no key forgotten in another tab while it signed in', async () => {
    const { signedIn } = await signInWith(ALICE, 'wif', async () => forgetStoredWifKeys(localStorage, 'alice'));

    assert.deepEqual(signedIn, ['wif']);
    assert.deepEqual(storedKeys(), []);
    assert.equal(h.tabWifs.size, 0);
  });

  it('leaves the login of another account that took its place meanwhile, signed in or refused', async () => {
    const { failure } = await signInWith(ALICE, 'wif', async () => storeCondenserLogin(localStorage, BOB));
    assert.equal(failure, undefined);
    assert.deepEqual(keptCondenserLogin(localStorage), BOB);
    assert.equal(stored.get('wif.alice@posting'), '"5Jposting"');

    h.signTransaction = async () => {
      storeCondenserLogin(localStorage, BOB);
      throw REFUSED_KEY;
    };
    assert.equal((await signInWith(ALICE, 'wif')).failure, REFUSED_KEY);
    assert.deepEqual(keptCondenserLogin(localStorage), BOB);
  });

  it('signs in by Keychain, leaving nothing saved', async () => {
    const { signedIn, failure } = await signInWith(ALICE_BY_KEYCHAIN, 'keychain');

    assert.equal(failure, undefined);
    assert.deepEqual(h.signedWith, ['keychain']);
    assert.deepEqual(signedIn, ['keychain']);
    assert.deepEqual(storedKeys(), []);
  });

  it('fails without asking anything when Keychain is not here at the sign-in', async () => {
    h.keychainInstalled = false;

    const { signedIn, failure } = await signInWith(ALICE_BY_KEYCHAIN, 'keychain');

    assert.ok(failure instanceof Error);
    assert.deepEqual(h.signedWith, []);
    assert.deepEqual(signedIn, []);
    assertStillKept(ALICE_BY_KEYCHAIN);
  });

  it('fails when Keychain never answers', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let asked = () => {};
      const isAsked = new Promise<void>((resolve) => (asked = resolve));
      h.signTransaction = () => {
        asked();
        return new Promise<string>(() => {});
      };
      const signingIn = signInWith(ALICE_BY_KEYCHAIN, 'keychain');
      await isAsked;

      mock.timers.tick(WALLET_EXTENSION_ANSWER_TIMEOUT_MS);

      const { signedIn, failure } = await signingIn;
      assert.ok(failure instanceof WalletExtensionTimeoutError);
      assert.deepEqual(signedIn, []);
      assertStillKept(ALICE_BY_KEYCHAIN);
    } finally {
      mock.timers.reset();
    }
  });

  it('fails without signing when the login challenge cannot be fetched, keeping the login', async () => {
    const unavailable = new Error('503 Service Unavailable');
    h.fetchChallenge = async () => {
      throw unavailable;
    };

    const { signedIn, failure } = await signInWith(ALICE, 'wif');

    assert.equal(failure, unavailable);
    assert.deepEqual(h.signedWith, []);
    assert.deepEqual(signedIn, []);
    assertStillKept(ALICE);
  });

  it('fails on a network error of the sign-in, keeping the login', async () => {
    const { signedIn, failure } = await signInWith(ALICE, 'wif', async () => {
      throw new TypeError('Failed to fetch');
    });

    assert.ok(failure instanceof TypeError);
    assert.deepEqual(signedIn, []);
    assertStillKept(ALICE);
  });

  it('fails when the account cannot be found to check the key with, keeping the login', async () => {
    h.signTransaction = async () => {
      throw new AuthFailureError('Account not found on the blockchain', 'auth_error.account_not_found');
    };

    const { failure } = await signInWith(ALICE, 'wif');

    assert.ok(failure instanceof AuthFailureError);
    assertStillKept(ALICE);
  });

  it('fails without signing in when the key is none of the account’s, keeping the login, which is the user’s to forget', async () => {
    h.signTransaction = async () => {
      throw REFUSED_KEY;
    };

    const { signedIn, failure } = await signInWith(ALICE, 'wif');

    assert.equal(failure, REFUSED_KEY);
    assert.deepEqual(signedIn, []);
    assertStillKept(ALICE);
  });

  it('leaves a key entered in place of a replaced one as the signer remembered it, the replaced one nowhere', async () => {
    h.signTransaction = async () => {
      // As SignerWif does, for a key that is the account's posting and active one
      forgetStoredWifKeys(localStorage, 'alice');
      for (const keyType of ['posting', 'active']) h.tabWifs.set(`alice@${keyType}`, '5Jentered');
      return 'signature';
    };

    const { signedIn, failure } = await signInWith(ALICE, 'wif');

    assert.equal(failure, undefined);
    assert.deepEqual(signedIn, ['wif']);
    assert.deepEqual([...h.tabWifs], [
      ['alice@posting', '5Jentered'],
      ['alice@active', '5Jentered']
    ]);
    assert.deepEqual(storedKeys(), []);
  });
});
