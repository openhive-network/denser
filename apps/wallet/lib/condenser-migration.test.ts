import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Under node's type stripping the `@/wallet/`, `@ui/`, `@hive/` and `@smart-signer/` aliases do not resolve
const packageFile = (path: string) => new URL(`../../../packages/${path}`, import.meta.url).href;
const MODULES: Record<string, string> = {
  '@hive/ui/lib/logging': `data:text/javascript,${encodeURIComponent(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop });'
  )}`,
  '@smart-signer/lib/condenser-migration': packageFile('smart-signer/lib/condenser-migration.ts'),
  '@smart-signer/lib/signer/credential-storage': packageFile('smart-signer/lib/signer/credential-storage.ts'),
  '@ui/lib/locale-cookie': packageFile('ui/lib/locale-cookie.ts'),
  '@hive/ui/lib/locale-cookie.ts': packageFile('ui/lib/locale-cookie.ts'),
  '@hive/ui/lib/pseudo-locale.ts': packageFile('ui/lib/pseudo-locale.ts'),
  '@/wallet/i18n/settings': new URL('../i18n/settings.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

class MemoryStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
  keys() {
    return [...this.items.keys()].sort();
  }
}

/** A cookie jar keyed by name: a write with `expires` in the past removes the cookie. */
class CookieJar {
  private cookies = new Map<string, string>();
  get cookie() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  set cookie(written: string) {
    const [pair, ...attributes] = written.split(';').map((part) => part.trim());
    const separator = pair.indexOf('=');
    const name = pair.slice(0, separator);
    const expired = attributes.some(
      (attribute) => attribute.toLowerCase().startsWith('expires=') && new Date(attribute.slice(8)) < new Date()
    );
    if (expired) this.cookies.delete(name);
    else this.cookies.set(name, pair.slice(separator + 1));
  }
  clear() {
    this.cookies.clear();
  }
}

const storage = new MemoryStorage();
const jar = new CookieJar();
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
Object.defineProperty(globalThis, 'document', { value: jar, configurable: true });
Object.defineProperty(globalThis, 'window', { value: { location: { pathname: '/wallet' } }, configurable: true });

const { WALLET_CONDENSER_MIGRATION } = await import('./condenser-migration.ts');

const CATALOG_NODE = 'https://api.openhive.network';

beforeEach(() => {
  storage.clear();
  jar.clear();
});

describe('WALLET_CONDENSER_MIGRATION', () => {
  it('takes no node choice from condenser’s endpoint cookie and still migrates the language', () => {
    jar.cookie = `user_preferred_api_endpoint=${CATALOG_NODE}; path=/`;
    storage.setItem('language', JSON.stringify('pl'));

    WALLET_CONDENSER_MIGRATION.migrateSettings();

    assert.equal(storage.getItem('node-endpoint'), null);
    assert.match(jar.cookie, /(^|; )NEXT_LOCALE=pl(;|$)/);
  });

  it('leaves a node choice already stored as it is', () => {
    jar.cookie = `user_preferred_api_endpoint=${CATALOG_NODE}; path=/`;
    storage.setItem('node-endpoint', JSON.stringify('https://api.hive.blog'));

    WALLET_CONDENSER_MIGRATION.migrateSettings();

    assert.equal(storage.getItem('node-endpoint'), JSON.stringify('https://api.hive.blog'));
  });

  it('expires the endpoint cookie on cleanup', () => {
    jar.cookie = `user_preferred_api_endpoint=${CATALOG_NODE}; path=/`;
    storage.setItem('language', JSON.stringify('pl'));

    WALLET_CONDENSER_MIGRATION.cleanupWithoutLogin();

    assert.doesNotMatch(jar.cookie, /user_preferred_api_endpoint=/);
    assert.equal(storage.getItem('language'), null);
  });
});
