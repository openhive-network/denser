import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const file = (path: string) => new URL(path, import.meta.url).href;
// Under node's type stripping the aliases do not resolve
const MODULES: Record<string, string> = {
  '@smart-signer/lib/signer/credential-storage': file('./credential-storage.ts'),
  '@smart-signer/lib/signer/tab-credentials': file('./tab-credentials.ts'),
  '@smart-signer/lib/utils': 'data:text/javascript,export const isStorageAvailable = () => globalThis.localStorage !== null;'
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { forgetReplacedKey, replaceRememberedKeys } = await import('./replaced-keys.ts');
const { forgetAllTabCredentials, getTabWif, rememberTabWif } = await import('./tab-credentials.ts');
const { keptCondenserLogin, storeCondenserLogin, wifCredentialKey } = await import('./credential-storage.ts');

/** In-memory `Storage`, as localStorage behaves. */
class StubStorage implements Storage {
  private readonly items = new Map<string, string>();
  get length(): number {
    return this.items.size;
  }
  clear(): void {
    this.items.clear();
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  text(): string {
    return JSON.stringify([...this.items]);
  }
}

let storage = new StubStorage();

beforeEach(() => {
  storage = new StubStorage();
  Object.assign(globalThis, { window: globalThis, localStorage: storage });
  forgetAllTabCredentials();
});

/** Saves `wif` in plaintext, as earlier versions did */
const save = (username: string, role: string, wif: string) =>
  storage.setItem(wifCredentialKey(username, role), JSON.stringify(wif));
const saved = (username: string, role: string): unknown =>
  JSON.parse(storage.getItem(wifCredentialKey(username, role)) ?? 'null');
const keepCondenserLogin = (postingWif: string, loginWithKeychain = false) =>
  storeCondenserLogin(storage, { username: 'alice', postingWif, loginWithKeychain });

describe('forgetReplacedKey', () => {
  it('forgets the key saved and remembered in this tab as that role, and as no other role or account', () => {
    for (const username of ['alice', 'bob']) {
      rememberTabWif(username, ['posting', 'active'], 'replaced');
      save(username, 'posting', 'replaced');
      save(username, 'active', 'replaced');
    }

    forgetReplacedKey('alice', 'posting', 'replaced');

    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(saved('alice', 'posting'), null);
    assert.equal(getTabWif('alice', 'active'), 'replaced');
    assert.equal(saved('alice', 'active'), 'replaced');
    assert.equal(getTabWif('bob', 'posting'), 'replaced');
    assert.equal(saved('bob', 'posting'), 'replaced');
  });

  it('leaves another key, saved or remembered in this tab', () => {
    rememberTabWif('alice', ['posting'], 'typed');
    save('alice', 'posting', 'replaced');
    forgetReplacedKey('alice', 'posting', 'replaced');
    assert.equal(getTabWif('alice', 'posting'), 'typed');
    assert.equal(saved('alice', 'posting'), null);

    rememberTabWif('alice', ['posting'], 'replaced');
    save('alice', 'posting', 'other');
    forgetReplacedKey('alice', 'posting', 'replaced');
    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(saved('alice', 'posting'), 'other');
  });

  it('forgets a login kept from Condenser with that key, which would bring it back', () => {
    keepCondenserLogin('replaced');
    save('alice', 'posting', 'replaced');

    forgetReplacedKey('alice', 'posting', 'replaced');

    assert.equal(storage.length, 0);
  });

  it('keeps a login kept from Condenser with another key, or for another role or account', () => {
    keepCondenserLogin('other');
    save('alice', 'posting', 'replaced');
    forgetReplacedKey('alice', 'posting', 'replaced');
    assert.equal(saved('alice', 'posting'), null);

    forgetReplacedKey('alice', 'active', 'other');
    forgetReplacedKey('bob', 'posting', 'other');
    assert.equal(keptCondenserLogin(storage)?.postingWif, 'other');
  });
});

describe('replaceRememberedKeys', () => {
  const NEW_WIFS = { posting: 'new-posting', active: 'new-active' };

  it('removes the saved key of each changed role and keeps the new one in this tab alone', () => {
    save('alice', 'posting', 'old-posting');
    save('alice', 'active', 'old-active');

    replaceRememberedKeys('alice', NEW_WIFS);

    assert.equal(getTabWif('alice', 'posting'), 'new-posting');
    assert.equal(getTabWif('alice', 'active'), 'new-active');
    assert.equal(storage.length, 0);
  });

  it('replaces the keys remembered in this tab, saving none', () => {
    rememberTabWif('alice', ['posting', 'active'], 'shared');

    replaceRememberedKeys('alice', NEW_WIFS);

    assert.equal(getTabWif('alice', 'posting'), 'new-posting');
    assert.equal(getTabWif('alice', 'active'), 'new-active');
    assert.equal(storage.length, 0);
  });

  it('remembers no key of a role none was remembered of', () => {
    save('alice', 'posting', 'old-posting');

    replaceRememberedKeys('alice', NEW_WIFS);

    assert.equal(getTabWif('alice', 'posting'), 'new-posting');
    assert.equal(getTabWif('alice', 'active'), null);
  });

  it('leaves the key of a role that was not changed, and the other accounts’ keys', () => {
    save('alice', 'posting', 'kept-posting');
    save('alice', 'active', 'old-active');
    save('bob', 'active', 'bob-active');
    rememberTabWif('bob', ['active'], 'bob-active');

    replaceRememberedKeys('alice', { active: 'new-active' });

    assert.equal(saved('alice', 'posting'), 'kept-posting');
    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(saved('alice', 'active'), null);
    assert.equal(getTabWif('alice', 'active'), 'new-active');
    assert.equal(saved('bob', 'active'), 'bob-active');
    assert.equal(getTabWif('bob', 'active'), 'bob-active');
    assert.doesNotMatch(storage.text(), /new-active/);
  });

  it('takes the key of a login kept from Condenser for a saved one, and leaves a login by Keychain', () => {
    keepCondenserLogin('old-posting');
    replaceRememberedKeys('alice', NEW_WIFS);
    assert.equal(keptCondenserLogin(storage), null);
    assert.equal(getTabWif('alice', 'posting'), 'new-posting');

    keepCondenserLogin('', true);
    replaceRememberedKeys('alice', { posting: 'newer-posting' });
    assert.equal(keptCondenserLogin(storage)?.loginWithKeychain, true);
    assert.equal(getTabWif('alice', 'posting'), 'newer-posting');
  });

  it('still replaces the keys of this tab where the browser gives no storage', () => {
    Object.assign(globalThis, { localStorage: null });
    rememberTabWif('alice', ['active'], 'old-active');

    replaceRememberedKeys('alice', NEW_WIFS);

    assert.equal(getTabWif('alice', 'active'), 'new-active');
    assert.equal(getTabWif('alice', 'posting'), null);
  });
});
