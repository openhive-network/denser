import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const STUBS: Record<string, string> = {
  '@hive/ui/lib/logging':
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop, debug: noop });',
  '@smart-signer/lib/utils': 'export const isStorageAvailable = () => true;',
  '@smart-signer/lib/auth/default-user': "export const defaultUser = { isLoggedIn: false, username: '' };",
  '@smart-signer/types/common': 'export let User;',
  '@ui/config/public-vars':
    'export const configuredHiveAuth = { enabled: true };' +
    ' export const configuredSignInMethods = { safeStorage: true, keychain: true, peakVault: false, metaMask: true, wif: true, googleDrive: true };',
};
// Under node's type stripping the `@smart-signer/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@smart-signer/lib/safe-json-parse': new URL('../safe-json-parse.ts', import.meta.url).href,
  '@smart-signer/lib/auth/known-login-type': new URL('./known-login-type.ts', import.meta.url).href,
  '@smart-signer/lib/signer/credential-storage': new URL('../signer/credential-storage.ts', import.meta.url).href,
  '@smart-signer/lib/signer/tab-credentials': new URL('../signer/tab-credentials.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const storage = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
  key: (index: number) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  }
};
Object.assign(globalThis, { window: globalThis, localStorage });

const { getUser, getAccounts, isLogoutStorageEvent } = await import('./user-localstore.ts');
const { rememberTabWif, getTabWif } = await import('../signer/tab-credentials.ts');

const stored = (username: string, loginType: string) => ({ isLoggedIn: true, username, loginType, keyType: 'posting' });
const userChange = (newValue: string) =>
  ({ storageArea: localStorage, key: 'user', newValue }) as unknown as StorageEvent;

describe('stored sessions of a login type the app no longer has', () => {
  beforeEach(() => storage.clear());

  it('reads the stored user as signed out', () => {
    storage.set('user', JSON.stringify(stored('alice', 'hivesigner')));
    assert.deepEqual(getUser(), { isLoggedIn: false, username: '' });

    storage.set('user', JSON.stringify(stored('alice', 'keychain')));
    assert.deepEqual(getUser(), stored('alice', 'keychain'));
  });

  it('leaves such an account out of the remembered accounts', () => {
    storage.set('accounts', JSON.stringify([stored('alice', 'hivesigner'), stored('bob', 'wif')]));
    assert.deepEqual(getAccounts(), [stored('bob', 'wif')]);
  });

  it('removes such an account and its credentials from storage, keeping the others', () => {
    storage.set('accounts', JSON.stringify([stored('alice', 'peakvault'), stored('bob', 'keychain')]));
    storage.set('wif.alice@posting', JSON.stringify('alice-wif'));
    storage.set('wif.bob@posting', JSON.stringify('bob-wif'));
    rememberTabWif('alice', ['posting'], 'alice-wif');
    rememberTabWif('bob', ['posting'], 'bob-wif');

    assert.deepEqual(getAccounts(), [stored('bob', 'keychain')]);
    assert.deepEqual(JSON.parse(storage.get('accounts') ?? ''), [stored('bob', 'keychain')]);
    assert.equal(storage.has('wif.alice@posting'), false);
    assert.equal(storage.get('wif.bob@posting'), JSON.stringify('bob-wif'));
    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(getTabWif('bob', 'posting'), 'bob-wif');
  });

  it('leaves the stored accounts as they are when every one is offered', () => {
    const accounts = JSON.stringify([stored('bob', 'keychain'), stored('carol', 'hbauth')]);
    storage.set('accounts', accounts);
    storage.set('wif.bob@posting', JSON.stringify('bob-wif'));
    assert.deepEqual(getAccounts(), JSON.parse(accounts));
    assert.equal(storage.get('accounts'), accounts);
    assert.equal(storage.has('wif.bob@posting'), true);
  });

  it("takes another tab's switch to such a user for a logout", () => {
    assert.equal(isLogoutStorageEvent(userChange(JSON.stringify(stored('alice', 'hivesigner')))), true);
    assert.equal(isLogoutStorageEvent(userChange(JSON.stringify(stored('alice', 'passkey')))), false);
  });
});
