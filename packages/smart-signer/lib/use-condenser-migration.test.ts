import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

// A deployment with Keychain sign-in on and the WIF sign-in off. Under node's type stripping the
// `@smart-signer/` aliases and extensionless imports do not resolve
const MODULES: Record<string, string> = {
  '@ui/config/public-vars': stub(
    'export const configuredHiveAuth = { enabled: true };' +
      ' export const configuredSignInMethods = { safeStorage: true, keychain: true, peakVault: false, metaMask: true, wif: false, googleDrive: true };'
  ),
  '@smart-signer/types/common': stub('export const LoginType = { keychain: "keychain", wif: "wif" };'),
  '@hive/ui/lib/logging': stub('const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop });'),
  '@smart-signer/lib/auth/known-login-type': new URL('./auth/known-login-type.ts', import.meta.url).href,
  '@smart-signer/lib/signer/keychain-presence': new URL('./signer/keychain-presence.ts', import.meta.url).href,
  './condenser-login-type': new URL('./condenser-login-type.ts', import.meta.url).href,
  './condenser-migration': new URL('./condenser-migration.ts', import.meta.url).href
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
const { useCondenserMigration } = await import('./use-condenser-migration.ts');
const { CONDENSER_LOGIN_KEYS, removeCondenserKeys } = await import('./condenser-migration.ts');

const PROFILE = {
  migratedFlagKey: 'condenser-migrated',
  logLabel: 'Condenser migration',
  migrateSettings: () => {},
  cleanupWithoutLogin: () => removeCondenserKeys(CONDENSER_LOGIN_KEYS),
  cleanup: () => removeCondenserKeys(CONDENSER_LOGIN_KEYS)
};

/** Plants Condenser's `autopost2` entry: hex-encoded, tab-separated username, posting key, memo key, owner key, Keychain flag */
function plantCondenserLogin(postingWif: string, loginWithKeychain: boolean) {
  const entry = ['alice', postingWif, '', '', loginWithKeychain ? 'true' : ''].join('\t');
  localStorage.setItem('autopost2', Buffer.from(entry, 'utf8').toString('hex'));
  localStorage.setItem('saveLogin', 'yes');
}

/** The offer `useCondenserMigration` makes on a page load */
async function loadPage() {
  let offer: unknown = 'not rendered';
  function Probe() {
    offer = useCondenserMigration(PROFILE).offer;
    return null;
  }
  const container = document.getElementById('root');
  assert.ok(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe)));
  await act(async () => root.unmount());
  return offer;
}

beforeEach(() => {
  localStorage.clear();
  Reflect.deleteProperty(window, 'hive_keychain');
});

describe('useCondenserMigration', () => {
  it('offers a Keychain login before Keychain defined itself, and nothing on the next load', async () => {
    plantCondenserLogin('none', true);

    assert.deepEqual(await loadPage(), {
      login: { username: 'alice', postingWif: 'none', loginWithKeychain: true },
      loginType: 'keychain'
    });
    assert.equal(localStorage.getItem('autopost2'), null);
    assert.equal(await loadPage(), null);
  });

  it('offers nothing for a posting key login when the WIF sign-in is off, and removes it', async () => {
    plantCondenserLogin('5Jposting', false);

    assert.equal(await loadPage(), null);
    assert.equal(localStorage.getItem('autopost2'), null);
  });
});
