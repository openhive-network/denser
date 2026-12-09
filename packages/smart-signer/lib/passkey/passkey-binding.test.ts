import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const STUBS: Record<string, string> = {
  '@ui/config/public-vars': 'export const configuredPasskeySigners = ["https://signer.syncad.com"];',
  '@ui/lib/storage-with-ttl':
    'const items = (globalThis.storedItems = new Map());' +
    ' export const StorageTTL = { PERMANENT: null };' +
    ' export const setStorageItem = (key, value) => items.set(key, value);' +
    ' export const getStorageItem = (key) => items.get(key) ?? null;' +
    ' export const removeStorageItem = (key) => items.delete(key);'
};
// Under node's type stripping the `@ui/` alias does not resolve
const MODULES: Record<string, string> = {
  '@ui/lib/passkey-signers': new URL('../../../ui/lib/passkey-signers.ts', import.meta.url).href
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

const { passkeyBindingOf, rememberPasskeyBinding, forgetPasskeyBinding } = await import('./passkey-binding.ts');

const PUBLIC_KEY = 'STM7SzVBFaUpKFCgTruZig4UVdRGzurFLvnudxkQbhX1eFtoTEoDc';

describe('passkeyBindingOf', () => {
  it('reads a binding whose origin is a configured signer, as that signer', () => {
    rememberPasskeyBinding('alice', { origin: 'https://signer.syncad.com/', publicKey: PUBLIC_KEY });

    assert.deepEqual(passkeyBindingOf('alice'), { origin: 'https://signer.syncad.com', publicKey: PUBLIC_KEY });
  });

  for (const origin of ['https://evil.example', 'http://signer.syncad.com', 'signer.syncad.com', '']) {
    it(`ignores a stored binding to the unconfigured origin "${origin}"`, () => {
      rememberPasskeyBinding('bob', { origin, publicKey: PUBLIC_KEY });

      assert.equal(passkeyBindingOf('bob'), null);
    });
  }

  it('is null once the binding is forgotten or when the stored value is malformed', () => {
    rememberPasskeyBinding('carol', { origin: 'https://signer.syncad.com', publicKey: PUBLIC_KEY });
    forgetPasskeyBinding('carol');
    assert.equal(passkeyBindingOf('carol'), null);

    (globalThis as { storedItems?: Map<string, unknown> }).storedItems?.set('passkey-signer-dave', { origin: 1 });
    assert.equal(passkeyBindingOf('dave'), null);
  });
});
