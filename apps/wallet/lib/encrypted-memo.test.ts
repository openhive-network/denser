import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import {
  encryptedMemoScope,
  hasEncryptedMemoMarker,
  isKeptEncryptedMemo,
  isMarkerOnlyMemo,
  memoToBroadcast,
  restoreEncryptedMemo
} from './encrypted-memo.ts';

// RetryValues' path aliases, which node's type stripping does not resolve; storage is the test's own.
const PACKAGES = new URL('../../../packages/', import.meta.url);
const STORAGE_STUB = `export const getStorageItem = () => null, setStorageItem = () => {}, removeStorageItem = () => {};
export const getItemsByPrefix = () => [];`;
const EARLIER_BROADCAST_STUB = 'export class EarlierBroadcastPendingError extends Error {}';
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@ui/lib/storage-with-ttl') return { url: dataModule(STORAGE_STUB), shortCircuit: true };
    if (specifier.startsWith('@ui/lib/'))
      return nextResolve(new URL(`ui/lib/${specifier.slice('@ui/lib/'.length)}.ts`, PACKAGES).href, context);
    if (specifier === '@hive/transaction/lib/unconfirmed-broadcasts')
      return { url: dataModule(EARLIER_BROADCAST_STUB), shortCircuit: true };
    if (specifier.startsWith('@hive/transaction/lib/'))
      return nextResolve(new URL(`transaction/lib/${specifier.slice('@hive/transaction/lib/'.length)}.ts`, PACKAGES).href, context);
    if (specifier.startsWith('@smart-signer/lib/'))
      return nextResolve(new URL(`smart-signer/lib/${specifier.slice('@smart-signer/lib/'.length)}.ts`, PACKAGES).href, context);
    return nextResolve(specifier, context);
  }
});
const { RetryValues } = await import(new URL('ui/lib/retry-values.ts', PACKAGES).href);

const ENCRYPTED = { plaintext: '#hello', toAccount: 'alice', ciphertext: '#8j3XSecWPyvLkxjZ' };

describe('memoToBroadcast', () => {
  it('broadcasts a memo without the `#` marker as typed', () => {
    assert.equal(memoToBroadcast('thanks for the coffee', 'alice', null), 'thanks for the coffee');
    assert.equal(memoToBroadcast('', 'alice', null), '');
  });

  it('broadcasts the ciphertext made for the same plaintext and recipient', () => {
    assert.equal(memoToBroadcast('#hello', 'alice', ENCRYPTED), ENCRYPTED.ciphertext);
  });

  it('has nothing to broadcast for a `#` memo not yet encrypted', () => {
    assert.equal(memoToBroadcast('#hello', 'alice', null), null);
  });

  it('has nothing to broadcast once the memo was edited after encrypting', () => {
    assert.equal(memoToBroadcast('#hello again', 'alice', ENCRYPTED), null);
  });

  it('has nothing to broadcast once the recipient changed: the ciphertext is for the old memo key', () => {
    assert.equal(memoToBroadcast('#hello', 'bob', ENCRYPTED), null);
  });
});

describe('hasEncryptedMemoMarker', () => {
  it('is true only for a leading `#`', () => {
    assert.equal(hasEncryptedMemoMarker('#hello'), true);
    assert.equal(hasEncryptedMemoMarker('hello #1'), false);
    assert.equal(hasEncryptedMemoMarker(''), false);
  });
});

describe('isMarkerOnlyMemo', () => {
  it('is true for the `#` marker alone or followed only by whitespace', () => {
    assert.equal(isMarkerOnlyMemo('#'), true);
    assert.equal(isMarkerOnlyMemo('#   '), true);
    assert.equal(isMarkerOnlyMemo('#\t\n'), true);
  });

  it('is false for a memo with text after `#`, a public memo, or an empty memo', () => {
    assert.equal(isMarkerOnlyMemo('#hello'), false);
    assert.equal(isMarkerOnlyMemo('# hello'), false);
    assert.equal(isMarkerOnlyMemo('hello'), false);
    assert.equal(isMarkerOnlyMemo(' #'), false);
    assert.equal(isMarkerOnlyMemo(''), false);
  });
});

describe('isKeptEncryptedMemo', () => {
  const KEPT = { toAccount: 'alice', ciphertext: ENCRYPTED.ciphertext };

  it('is true only for an object with a string recipient and ciphertext and no plaintext', () => {
    assert.equal(isKeptEncryptedMemo(KEPT), true);
    assert.equal(isKeptEncryptedMemo(ENCRYPTED), false);
    assert.equal(isKeptEncryptedMemo({ ...KEPT, ciphertext: 7 }), false);
    assert.equal(isKeptEncryptedMemo({ toAccount: 'alice' }), false);
    assert.equal(isKeptEncryptedMemo('#8j3XSecWPyvLkxjZ'), false);
    assert.equal(isKeptEncryptedMemo(null), false);
  });
});

describe('encryptedMemoScope', () => {
  it('names the sender and recipient, and the plaintext only by digest', async () => {
    const scope = await encryptedMemoScope('bob', 'alice', '#hello');
    assert.match(scope, /^bob\/transfers\/alice\/[0-9a-f]{64}$/);
    assert.equal(scope.includes('hello'), false);
    assert.equal(await encryptedMemoScope('bob', 'alice', '#hello'), scope);
  });

  it('differs for another recipient or another plaintext', async () => {
    const scope = await encryptedMemoScope('bob', 'alice', '#hello');
    assert.notEqual(await encryptedMemoScope('bob', 'carol', '#hello'), scope);
    assert.notEqual(await encryptedMemoScope('bob', 'alice', '#hello again'), scope);
  });
});

describe('an encrypted memo kept for a retry', () => {
  /** The memos one page of the browser keeps, over the storage every page shares. */
  function browser() {
    const items = new Map<string, unknown>();
    const store = {
      get: (key: string) => (items.has(key) ? JSON.parse(JSON.stringify(items.get(key))) : null),
      set: (key: string, value: unknown) => items.set(key, value),
      remove: (key: string) => items.delete(key),
      keys: (prefix: string) => [...items.keys()].filter((key) => key.startsWith(prefix))
    };
    const page = () => new RetryValues({ name: 'encrypted-memos', isValue: isKeptEncryptedMemo, store });
    const keep = async (toAccount: string, plaintext: string, ciphertext: string) =>
      page().keep(await encryptedMemoScope('bob', toAccount, plaintext), { toAccount, ciphertext });
    const find = async (toAccount: string, plaintext: string) =>
      restoreEncryptedMemo(plaintext, toAccount, page().peek(await encryptedMemoScope('bob', toAccount, plaintext)));
    return { items, keep, find };
  }

  it('is stored without its plaintext, and found again for the same memo and recipient', async () => {
    const { items, keep, find } = browser();
    await keep('alice', '#my exchange deposit secret', '#8j3XSecWPyvLkxjZ');
    assert.equal(JSON.stringify([...items]).includes('deposit secret'), false);
    assert.deepEqual(await find('alice', '#my exchange deposit secret'), {
      plaintext: '#my exchange deposit secret',
      toAccount: 'alice',
      ciphertext: '#8j3XSecWPyvLkxjZ'
    });
    assert.equal(await find('alice', '#another secret'), null);
  });

  it('does not replace the memo kept for another recipient', async () => {
    const { keep, find } = browser();
    await keep('alice', '#hello', '#forAlice');
    await keep('carol', '#hello', '#forCarol');
    assert.equal((await find('alice', '#hello'))?.ciphertext, '#forAlice');
    assert.equal((await find('carol', '#hello'))?.ciphertext, '#forCarol');
  });
});
