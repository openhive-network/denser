import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const file = (path: string) => new URL(path, import.meta.url).href;
const SILENT_LOGGER = stub('const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop, debug: noop });');

/** The sign-in methods the deployment offers */
const offered = new Set<string>();
Object.assign(globalThis, { offeredLoginTypes: offered });

// Under node's type stripping the `@smart-signer/` aliases and extensionless imports do not resolve
const MODULES: Record<string, string> = {
  '@smart-signer/types/common': stub(
    'export const LoginType = { keychain: "keychain", wif: "wif" }; export let User;'
  ),
  '@smart-signer/lib/auth/known-login-type': stub(
    'export const isLoginTypeOffered = (loginType) => globalThis.offeredLoginTypes.has(loginType);' +
      ' export const hasKnownLoginType = ({ loginType }) => isLoginTypeOffered(loginType);'
  ),
  '@smart-signer/lib/utils': stub('export const isStorageAvailable = () => true;'),
  '@hive/ui/lib/logging': SILENT_LOGGER,
  './logging': SILENT_LOGGER,
  '@ui/lib/storage-with-ttl': file('../../ui/lib/storage-with-ttl.ts'),
  '@smart-signer/lib/safe-json-parse': file('./safe-json-parse.ts'),
  '@smart-signer/lib/auth/accounts': file('./auth/accounts.ts'),
  '@smart-signer/lib/auth/default-user': stub('export const defaultUser = { isLoggedIn: false, username: "" };'),
  '@smart-signer/lib/auth/key-protection-reminder': file('./auth/key-protection-reminder.ts'),
  '@smart-signer/lib/auth/user-localstore': file('./auth/user-localstore.ts'),
  '@smart-signer/lib/signer/credential-storage': file('./signer/credential-storage.ts'),
  '@smart-signer/lib/signer/keychain-presence': file('./signer/keychain-presence.ts'),
  '@smart-signer/lib/signer/tab-credentials': file('./signer/tab-credentials.ts'),
  './condenser-login-type': file('./condenser-login-type.ts'),
  './condenser-migration': file('./condenser-migration.ts')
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
const { forgetStoredWifKeys, keptCondenserLogin, storeCondenserLogin, storedWifKeys } = await import(
  './signer/credential-storage.ts'
);

const DAY_MS = 24 * 60 * 60 * 1000;
const PROFILE = {
  migratedFlagKey: 'condenser-migrated',
  logLabel: 'Condenser migration',
  migrateSettings: () => {},
  cleanupWithoutLogin: () => removeCondenserKeys(CONDENSER_LOGIN_KEYS),
  cleanup: () => removeCondenserKeys(CONDENSER_LOGIN_KEYS)
};
const WITH_KEY = { login: { username: 'alice', postingWif: '5Jposting', loginWithKeychain: false }, loginType: 'wif' };
const BY_KEYCHAIN = { login: { username: 'alice', postingWif: '', loginWithKeychain: true }, loginType: 'keychain' };
const BOBS_LOGIN = { username: 'bob', postingWif: '5Jbobs', loginWithKeychain: false };

/** Plants Condenser's `autopost2` entry: hex-encoded, tab-separated username, posting key, memo key, owner key, Keychain flag */
function plantCondenserLogin(postingWif: string, loginWithKeychain: boolean, username = 'alice') {
  const entry = [username, postingWif, '', '', loginWithKeychain ? 'true' : ''].join('\t');
  localStorage.setItem('autopost2', Buffer.from(entry, 'utf8').toString('hex'));
  localStorage.setItem('saveLogin', 'yes');
}

const storeSignedIn = (username: string) =>
  localStorage.setItem('user', JSON.stringify({ isLoggedIn: true, username, loginType: 'keychain', keyType: 'posting' }));

const savedKeys = () => storedWifKeys(localStorage, 'alice').map(({ wif }) => wif);

type Migration = ReturnType<typeof useCondenserMigration>;

/** Loads a page, does `visit` on it and leaves it; the offer the page made as it loaded, and as it was left */
async function loadPage(visit?: (migration: Migration) => void) {
  const shown: Array<Migration['offer']> = [];
  let migration: Migration | undefined;
  function Probe() {
    migration = useCondenserMigration(PROFILE);
    return null;
  }
  const container = document.getElementById('root');
  assert.ok(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe)));
  assert.ok(migration);
  const { offer } = migration;
  const loaded = migration;
  if (visit) await act(async () => visit(loaded));
  shown.push(offer, migration.offer);
  await act(async () => root.unmount());
  return { onLoad: shown[0], onLeave: shown[1] };
}

/** What another tab does to the storage, which this page hears of */
function inAnotherTab(change: () => void) {
  change();
  window.dispatchEvent(new dom.window.StorageEvent('storage', { storageArea: localStorage }));
}

beforeEach(() => {
  localStorage.clear();
  for (const loginType of ['keychain', 'wif', 'hbauth']) offered.add(loginType);
  Reflect.deleteProperty(window, 'hive_keychain');
});

afterEach(() => mock.restoreAll());

describe('useCondenserMigration', () => {
  it('offers a login with a posting key on every page load until it is answered, Condenser’s entry gone at once', async () => {
    plantCondenserLogin('5Jposting', false);

    assert.deepEqual((await loadPage()).onLoad, WITH_KEY);
    assert.equal(localStorage.getItem('autopost2'), null);
    assert.equal(localStorage.getItem('saveLogin'), null);
    assert.deepEqual((await loadPage()).onLoad, WITH_KEY);
    assert.deepEqual(savedKeys(), ['5Jposting']);
  });

  it('offers a Keychain login before Keychain defined itself', async () => {
    plantCondenserLogin('none', true);

    assert.deepEqual((await loadPage()).onLoad, BY_KEYCHAIN);
    assert.deepEqual((await loadPage()).onLoad, BY_KEYCHAIN);
  });

  it('asks again a day after "Not now" when a key is saved with the login, which stays', async () => {
    plantCondenserLogin('5Jposting', false);
    assert.equal((await loadPage(({ putOffOffer }) => putOffOffer())).onLeave, null);

    assert.equal((await loadPage()).onLoad, null);
    assert.deepEqual(savedKeys(), ['5Jposting']);
    const tomorrow = Date.now() + DAY_MS + 1000;
    mock.method(Date, 'now', () => tomorrow);
    assert.deepEqual((await loadPage()).onLoad, WITH_KEY);
  });

  it('asks no more after "Not now" to a login without a key', async () => {
    plantCondenserLogin('none', true);
    assert.equal((await loadPage(({ putOffOffer }) => putOffOffer())).onLeave, null);

    const tomorrow = Date.now() + DAY_MS + 1000;
    mock.method(Date, 'now', () => tomorrow);
    assert.equal((await loadPage()).onLoad, null);
  });

  it('asks again on the next page load when the notice was only closed', async () => {
    plantCondenserLogin('5Jposting', false);
    assert.equal((await loadPage(({ closeOffer }) => closeOffer())).onLeave, null);

    assert.deepEqual((await loadPage()).onLoad, WITH_KEY);
  });

  it('asks nobody who is signed in to the account already, and leaves the key saved for the session', async () => {
    plantCondenserLogin('5Jposting', false);
    storeSignedIn('alice');

    assert.equal((await loadPage()).onLoad, null);
    assert.equal(localStorage.getItem('condenserLogin'), null);
    assert.equal(localStorage.getItem('wif.alice@posting'), '"5Jposting"');
  });

  it('asks a user signed in to another account', async () => {
    plantCondenserLogin('5Jposting', false);
    storeSignedIn('bob');

    assert.deepEqual((await loadPage()).onLoad, WITH_KEY);
  });

  it('closes once another tab signed in to the account or had the key forgotten, not for anything else', async () => {
    plantCondenserLogin('5Jposting', false);

    assert.deepEqual((await loadPage(() => inAnotherTab(() => storeSignedIn('bob')))).onLeave, WITH_KEY);
    assert.equal((await loadPage(() => inAnotherTab(() => storeSignedIn('alice')))).onLeave, null);
    localStorage.removeItem('user');
    assert.equal((await loadPage(() => inAnotherTab(() => forgetStoredWifKeys(localStorage, 'alice')))).onLeave, null);
    assert.equal((await loadPage()).onLoad, null);
  });

  it('makes way for a login of another account found later, its own key staying saved', async () => {
    plantCondenserLogin('5Jposting', false);
    await loadPage();
    plantCondenserLogin('5Jbobs', false, 'bob');

    assert.deepEqual((await loadPage()).onLoad, { login: BOBS_LOGIN, loginType: 'wif' });
    assert.equal(localStorage.getItem('wif.alice@posting'), '"5Jposting"');
  });

  it('closes once another tab found a login of another account', async () => {
    plantCondenserLogin('5Jposting', false);

    const { onLeave } = await loadPage(() => inAnotherTab(() => storeCondenserLogin(localStorage, BOBS_LOGIN)));

    assert.equal(onLeave, null);
    assert.deepEqual(savedKeys(), ['5Jposting']);
  });

  it('leaves the login of another account alone after "Not now"', async () => {
    plantCondenserLogin('none', true);

    await loadPage(({ putOffOffer }) => {
      storeCondenserLogin(localStorage, BOBS_LOGIN);
      putOffOffer();
    });

    assert.deepEqual(keptCondenserLogin(localStorage), BOBS_LOGIN);
  });

  it('writes nothing to the storage when another tab changed it', async () => {
    plantCondenserLogin('5Jposting', false);
    const writes: string[] = [];

    await loadPage(() => {
      const setItem = dom.window.Storage.prototype.setItem;
      mock.method(dom.window.Storage.prototype, 'setItem', function (this: Storage, key: string, value: string) {
        writes.push(key);
        setItem.call(this, key, value);
      });
      inAnotherTab(() => {});
    });

    assert.deepEqual(writes, []);
  });

  it('offers nothing for a posting key login when the WIF sign-in is off, and removes it', async () => {
    offered.delete('wif');
    plantCondenserLogin('5Jposting', false);

    assert.equal((await loadPage()).onLoad, null);
    assert.equal(localStorage.getItem('autopost2'), null);
    assert.deepEqual(savedKeys(), []);
  });

  it('leaves Condenser’s entry for the next page load when the storage is full', async () => {
    plantCondenserLogin('5Jposting', false);
    const setItem = dom.window.Storage.prototype.setItem;
    const full = mock.method(dom.window.Storage.prototype, 'setItem', function (this: Storage, key: string, value: string) {
      if (key === 'condenserLogin') throw new Error('QuotaExceededError');
      setItem.call(this, key, value);
    });

    assert.equal((await loadPage()).onLoad, null);
    assert.notEqual(localStorage.getItem('autopost2'), null);
    full.mock.restore();
    assert.deepEqual((await loadPage()).onLoad, WITH_KEY);
    assert.equal(localStorage.getItem('autopost2'), null);
  });
});
