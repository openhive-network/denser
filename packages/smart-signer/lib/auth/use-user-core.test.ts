import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const signedOut = { isLoggedIn: false, username: '' };

// Under node's type stripping the `@smart-signer/` aliases and extensionless imports do not resolve
const MODULES: Record<string, string> = {
  '@tanstack/react-query': stub(
    `export const useQueryClient = () => ({}); export const useQuery = () => ({ data: ${JSON.stringify(signedOut)} });`
  ),
  '@smart-signer/lib/query-keys': stub("export const QUERY_KEY = { user: 'user', accounts: 'accounts' };"),
  '@smart-signer/lib/auth/default-user': stub(`export const defaultUser = ${JSON.stringify(signedOut)};`),
  '@smart-signer/types/common': stub('export let User;'),
  '@smart-signer/lib/auth/account-sync': stub('export const subscribeAccountsChanged = () => () => {};'),
  '@smart-signer/lib/auth/auth-storage-desync': stub('export const subscribeAuthStorageDesync = () => () => {};'),
  '@smart-signer/lib/auth/active-user': stub('export const followStoredAccounts = () => {};'),
  '@smart-signer/lib/auth/logout-notice': stub(
    'export const notifyOtherTabLogout = () => {}; export const notifyOwnLogout = () => {};'
  ),
  '@smart-signer/lib/utils': stub('export const isStorageAvailable = () => true;'),
  '@ui/lib/logging': stub('export const getLogger = () => ({ warn() {}, error() {} });'),
  '@hive/ui/lib/logging': stub('export const getLogger = () => ({ warn() {}, error() {}, info() {}, debug() {} });'),
  '@ui/hooks/use-query-error-effect': stub('export const useQueryErrorEffect = () => {};'),
  '@ui/config/public-vars': stub(
    'export const configuredHiveAuth = { enabled: true };' +
      ' export const configuredSignInMethods = { safeStorage: true, keychain: true, peakVault: false, metaMask: true, wif: true, googleDrive: true };'
  ),
  './user-query': stub('export const userQueryOptions = {};'),
  './user-localstore': new URL('./user-localstore.ts', import.meta.url).href,
  '@smart-signer/lib/safe-json-parse': new URL('../safe-json-parse.ts', import.meta.url).href,
  '@smart-signer/lib/auth/known-login-type': new URL('./known-login-type.ts', import.meta.url).href,
  '@smart-signer/lib/signer/credential-storage': new URL('../signer/credential-storage.ts', import.meta.url).href,
  '@smart-signer/lib/signer/tab-credentials': new URL('../signer/tab-credentials.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true
});
const { createRoot } = await import('react-dom/client');
const { useUserCore } = await import('./use-user-core.ts');

const stored = (username: string, loginType: string) => ({ isLoggedIn: true, username, loginType, keyType: 'posting' });

describe('useUserCore on load', () => {
  it('removes a remembered account of a switched-off sign-in method while signed out', async () => {
    localStorage.setItem('user', JSON.stringify(signedOut));
    localStorage.setItem('accounts', JSON.stringify([stored('guest4test', 'peakvault'), stored('gtg', 'keychain')]));
    localStorage.setItem('wif.guest4test@posting', JSON.stringify('guest-wif'));

    function Probe() {
      useUserCore({}, () => {});
      return null;
    }
    const container = document.getElementById('root');
    assert.ok(container);
    const root = createRoot(container);
    await act(async () => root.render(createElement(Probe)));

    assert.deepEqual(JSON.parse(localStorage.getItem('accounts') ?? ''), [stored('gtg', 'keychain')]);
    assert.equal(localStorage.getItem('wif.guest4test@posting'), null);
    assert.deepEqual(JSON.parse(localStorage.getItem('user') ?? ''), signedOut);
    await act(async () => root.unmount());
  });
});
