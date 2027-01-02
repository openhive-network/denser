import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  adoptCondenserLogin,
  clearAccountCredentials,
  clearAccountTokens,
  clearAllCredentials,
  clearStoredDriveEncryptionKeys,
  forgetStoredWifKeys,
  googleRefreshTokenCredentialKey,
  hiveAuthCredentialKey,
  keptCondenserLogin,
  readCredential,
  removeCondenserLoginOf,
  removeStoredWifKeys,
  storeCondenserLogin,
  storedWifKeyOwners,
  storedWifKeys,
  storedWifKeyTypes,
  wifCredentialKey
} from './credential-storage.ts';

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

  keys(): string[] {
    return [...this.items.keys()].sort();
  }
}

const hiveAuthData = (username: string, token: string) => JSON.stringify({ username, token, expire: 1, key: 'k' });
const ownedBy = (username: string) => (legacyValue: string) => JSON.parse(legacyValue).username === username;
const neverLegacyOwner = () => false;

describe('readCredential', () => {
  it('keeps one credential per account: two HiveAuth accounts each read their own', () => {
    const storage = new StubStorage();
    storage.setItem(hiveAuthCredentialKey('alice').key, hiveAuthData('alice', 'token-a'));
    storage.setItem(hiveAuthCredentialKey('bob').key, hiveAuthData('bob', 'token-b'));

    assert.equal(readCredential(storage, hiveAuthCredentialKey('alice'), neverLegacyOwner), hiveAuthData('alice', 'token-a'));
    assert.equal(readCredential(storage, hiveAuthCredentialKey('bob'), neverLegacyOwner), hiveAuthData('bob', 'token-b'));
  });

  it('moves the shared legacy entry to the account it belongs to, on that account\'s first read', () => {
    const storage = new StubStorage();
    storage.setItem('hiveAuthData', hiveAuthData('alice', 'token-a'));

    assert.equal(readCredential(storage, hiveAuthCredentialKey('bob'), ownedBy('bob')), null);
    assert.deepEqual(storage.keys(), ['hiveAuthData']);

    assert.equal(readCredential(storage, hiveAuthCredentialKey('alice'), ownedBy('alice')), hiveAuthData('alice', 'token-a'));
    assert.deepEqual(storage.keys(), ['hiveAuthData.alice']);
  });

  it('prefers the account\'s own credential over the legacy entry', () => {
    const storage = new StubStorage();
    storage.setItem('google_refresh_token', 'legacy-token');
    storage.setItem(googleRefreshTokenCredentialKey('alice').key, 'alice-token');

    assert.equal(readCredential(storage, googleRefreshTokenCredentialKey('alice'), () => true), 'alice-token');
    assert.equal(storage.getItem('google_refresh_token'), 'legacy-token');
  });
});

/** The credentials of two accounts, one's name the start of the other's */
function storageOfTwoAccounts(): StubStorage {
  const storage = new StubStorage();
  for (const username of ['alice', 'alice2']) {
    storage.setItem(wifCredentialKey(username, 'posting'), '"wif"');
    storage.setItem(wifCredentialKey(username, 'active'), '"wif"');
    storage.setItem(hiveAuthCredentialKey(username).key, hiveAuthData(username, 'token'));
    storage.setItem(googleRefreshTokenCredentialKey(username).key, 'refresh');
    storage.setItem(`gdrive_encryption_key_wif.${username}`, 'wif');
  }
  storage.setItem('user', '{}');
  return storage;
}

describe('clearAccountTokens', () => {
  it('removes the tokens of the account only, and leaves its WIF keys and a login kept from Condenser', () => {
    const storage = storageOfTwoAccounts();
    storeCondenserLogin(storage, { username: 'alice', postingWif: 'posting-wif', loginWithKeychain: false });

    clearAccountTokens(storage, 'alice');

    assert.deepEqual(storage.keys(), [
      'condenserLogin',
      'gdrive_encryption_key_wif.alice2',
      'google_refresh_token.alice2',
      'hiveAuthData.alice2',
      'user',
      'wif.alice2@active',
      'wif.alice2@posting',
      'wif.alice@active',
      'wif.alice@posting'
    ]);
  });
});

describe('clearAccountCredentials', () => {
  it('removes every credential of the account and leaves the other accounts\' usable', () => {
    const storage = storageOfTwoAccounts();

    clearAccountCredentials(storage, 'alice');

    assert.deepEqual(storage.keys(), [
      'gdrive_encryption_key_wif.alice2',
      'google_refresh_token.alice2',
      'hiveAuthData.alice2',
      'user',
      'wif.alice2@active',
      'wif.alice2@posting'
    ]);
    assert.equal(readCredential(storage, hiveAuthCredentialKey('alice2'), neverLegacyOwner), hiveAuthData('alice2', 'token'));
  });
});

describe('forgetStoredWifKeys', () => {
  it('removes the WIF keys of the account only, of every role', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'posting'), '"wif"');
    storage.setItem(wifCredentialKey('alice', 'active'), '"wif"');
    storage.setItem(wifCredentialKey('alice2', 'posting'), '"wif"');
    storage.setItem(hiveAuthCredentialKey('alice').key, hiveAuthData('alice', 'token'));

    forgetStoredWifKeys(storage, 'alice');

    assert.deepEqual(storage.keys(), ['hiveAuthData.alice', 'wif.alice2@posting']);
  });
});

describe('storedWifKeyOwners', () => {
  it('names each account with a stored posting or active key once', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'posting'), '"wif"');
    storage.setItem(wifCredentialKey('alice', 'active'), '"wif"');
    storage.setItem(wifCredentialKey('bob', 'active'), '"wif"');
    storage.setItem(wifCredentialKey('carol', 'owner'), '"wif"');
    storage.setItem(wifCredentialKey('dave', 'posting'), 'not json');
    storage.setItem('wif.@posting', '"wif"');

    assert.deepEqual(storedWifKeyOwners(storage).sort(), ['alice', 'bob']);
  });
});

describe('clearAllCredentials', () => {
  it('removes the credentials of every account and the legacy entries, and nothing else', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'posting'), '"wif"');
    storage.setItem(wifCredentialKey('bob', 'owner'), '"wif"');
    storage.setItem(hiveAuthCredentialKey('bob').key, hiveAuthData('bob', 'token'));
    storage.setItem(googleRefreshTokenCredentialKey('carol').key, 'refresh');
    storage.setItem('hiveAuthData', hiveAuthData('dave', 'token'));
    storage.setItem('google_refresh_token', 'refresh');
    storage.setItem('gdrive_encryption_key_wif', 'wif');
    storage.setItem('user', '{}');
    storage.setItem('accounts', '[]');

    clearAllCredentials(storage);

    assert.deepEqual(storage.keys(), ['accounts', 'user']);
  });
});

describe('storedWifKeyTypes', () => {
  it('finds one key stored as both the posting and the active key', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'posting'), JSON.stringify('shared-wif'));
    storage.setItem(wifCredentialKey('alice', 'active'), JSON.stringify('shared-wif'));

    assert.deepEqual(storedWifKeyTypes(storage, 'alice', 'posting'), ['posting', 'active']);
    assert.deepEqual(storedWifKeyTypes(storage, 'alice', 'active'), ['posting', 'active']);
  });

  it('keeps distinct keys to their own key types', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'posting'), JSON.stringify('posting-wif'));
    storage.setItem(wifCredentialKey('alice', 'active'), JSON.stringify('active-wif'));

    assert.deepEqual(storedWifKeyTypes(storage, 'alice', 'posting'), ['posting']);
    assert.deepEqual(storedWifKeyTypes(storage, 'alice', 'active'), ['active']);
  });

  it('finds nothing when the key type has no stored key, and ignores other accounts', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'posting'), JSON.stringify('shared-wif'));
    storage.setItem(wifCredentialKey('bob', 'active'), JSON.stringify('shared-wif'));

    assert.deepEqual(storedWifKeyTypes(storage, 'alice', 'active'), []);
    assert.deepEqual(storedWifKeyTypes(storage, 'alice', 'posting'), ['posting']);
  });
});

describe('storedWifKeys', () => {
  it('reads the plaintext keys of the account only, posting first, skipping an entry that is no key', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'active'), JSON.stringify('active-wif'));
    storage.setItem(wifCredentialKey('alice', 'posting'), JSON.stringify('posting-wif'));
    storage.setItem(wifCredentialKey('alice', 'owner'), JSON.stringify('owner-wif'));
    storage.setItem(wifCredentialKey('alice2', 'posting'), JSON.stringify('other-wif'));
    storage.setItem(wifCredentialKey('bob', 'posting'), 'not json');

    assert.deepEqual(storedWifKeys(storage, 'alice'), [
      { keyType: 'posting', wif: 'posting-wif' },
      { keyType: 'active', wif: 'active-wif' }
    ]);
    assert.deepEqual(storedWifKeys(storage, 'bob'), []);
  });

  it('removes only the named key types of the account', () => {
    const storage = new StubStorage();
    storage.setItem(wifCredentialKey('alice', 'posting'), JSON.stringify('posting-wif'));
    storage.setItem(wifCredentialKey('alice', 'active'), JSON.stringify('active-wif'));
    storage.setItem(wifCredentialKey('bob', 'posting'), JSON.stringify('bob-wif'));

    removeStoredWifKeys(storage, 'alice', ['posting']);

    assert.deepEqual(storage.keys(), [wifCredentialKey('alice', 'active'), wifCredentialKey('bob', 'posting')]);
  });
});

describe('clearStoredDriveEncryptionKeys', () => {
  it('removes the encryption key of every account and the shared entry, and keeps the WIF keys and tokens', () => {
    const storage = new StubStorage();
    storage.setItem('gdrive_encryption_key_wif', 'shared');
    storage.setItem('gdrive_encryption_key_wif.alice', 'alice-key');
    storage.setItem('gdrive_encryption_key_wif.bob', 'bob-key');
    storage.setItem(googleRefreshTokenCredentialKey('alice').key, 'refresh');
    storage.setItem(wifCredentialKey('alice', 'posting'), JSON.stringify('posting-wif'));

    clearStoredDriveEncryptionKeys(storage);

    assert.deepEqual(storage.keys(), ['google_refresh_token.alice', wifCredentialKey('alice', 'posting')]);
  });
});

describe('a login kept from Condenser', () => {
  const ALICE = { username: 'alice', postingWif: 'posting-wif', loginWithKeychain: false };
  const BOB = { username: 'bob', postingWif: 'bobs-wif', loginWithKeychain: false };
  const BY_KEYCHAIN = { username: 'alice', postingWif: '', loginWithKeychain: true };

  function keeping(login: typeof ALICE): StubStorage {
    const storage = new StubStorage();
    storeCondenserLogin(storage, login);
    return storage;
  }

  it('is read as it was kept', () => {
    assert.deepEqual(keptCondenserLogin(keeping(ALICE)), ALICE);
    assert.deepEqual(keptCondenserLogin(keeping(BY_KEYCHAIN)), BY_KEYCHAIN);
    assert.equal(keptCondenserLogin(new StubStorage()), null);
  });

  it('is none when the entry is not one', () => {
    for (const entry of ['', 'not json', 'null', '"text"', '{}', '{"username":"alice"}']) {
      const storage = new StubStorage();
      storage.setItem('condenserLogin', entry);
      assert.equal(keptCondenserLogin(storage), null, entry);
    }
  });

  it('counts its key as a posting key stored in plaintext for its account', () => {
    const storage = keeping(ALICE);

    assert.deepEqual(storedWifKeys(storage, 'alice'), [{ keyType: 'posting', wif: 'posting-wif' }]);
    assert.deepEqual(storedWifKeys(storage, 'bob'), []);
    assert.deepEqual(storedWifKeyOwners(storage), ['alice']);
  });

  it('counts for no key without one', () => {
    const storage = keeping(BY_KEYCHAIN);

    assert.deepEqual(storedWifKeys(storage, 'alice'), []);
    assert.deepEqual(storedWifKeyOwners(storage), []);
  });

  it('goes with the plaintext keys of its account: moved, forgotten, or removed with the account', () => {
    const removals: Array<(storage: Storage, username: string) => void> = [
      (storage, username) => removeStoredWifKeys(storage, username, ['posting']),
      forgetStoredWifKeys,
      clearAccountCredentials
    ];
    for (const remove of removals) {
      const storage = keeping(ALICE);
      remove(storage, 'bob');
      assert.deepEqual(keptCondenserLogin(storage), ALICE);
      remove(storage, 'alice');
      assert.deepEqual(storage.keys(), []);
    }
  });

  it('stays when only keys of another role are moved', () => {
    const storage = keeping(ALICE);
    removeStoredWifKeys(storage, 'alice', ['active']);
    assert.deepEqual(keptCondenserLogin(storage), ALICE);
  });

  it('goes with a sign-out, as do entries of Condenser itself left behind', () => {
    const storage = keeping(ALICE);
    for (const key of ['autopost2', 'autopost', 'saveLogin']) storage.setItem(key, '1');
    storage.setItem('NEXT_LOCALE', 'pl');

    clearAllCredentials(storage);

    assert.deepEqual(storage.keys(), ['NEXT_LOCALE']);
  });

  it('leaves its key stored as earlier versions stored keys, once signed in with', () => {
    const storage = keeping(ALICE);

    adoptCondenserLogin(storage, 'alice');

    assert.deepEqual(storage.keys(), ['wif.alice@posting']);
    assert.equal(storage.getItem('wif.alice@posting'), '"posting-wif"');
    assert.deepEqual(storedWifKeys(storage, 'alice'), [{ keyType: 'posting', wif: 'posting-wif' }]);
  });

  it('leaves no key once signed in with by Keychain, or forgotten meanwhile', () => {
    const byKeychain = keeping(BY_KEYCHAIN);
    adoptCondenserLogin(byKeychain, 'alice');
    assert.deepEqual(byKeychain.keys(), []);

    const forgotten = keeping(ALICE);
    removeCondenserLoginOf(forgotten, 'alice');
    adoptCondenserLogin(forgotten, 'alice');
    assert.deepEqual(forgotten.keys(), []);
  });

  it('stays as it is when another account signed in or gave up its login', () => {
    for (const answer of [adoptCondenserLogin, removeCondenserLoginOf]) {
      const storage = keeping(ALICE);
      answer(storage, 'bob');
      assert.deepEqual(keptCondenserLogin(storage), ALICE);
      assert.deepEqual(storage.keys(), ['condenserLogin']);
    }
  });

  it('makes room for the login of another account, its key staying stored as its own account’s', () => {
    const storage = keeping(ALICE);

    storeCondenserLogin(storage, BOB);

    assert.deepEqual(keptCondenserLogin(storage), BOB);
    assert.equal(storage.getItem('wif.alice@posting'), '"posting-wif"');
    assert.deepEqual(storedWifKeyOwners(storage).sort(), ['alice', 'bob']);
  });

  it('is replaced by a newer one of the same account', () => {
    const storage = keeping(ALICE);

    storeCondenserLogin(storage, { ...ALICE, postingWif: 'new-posting-wif' });

    assert.deepEqual(storedWifKeys(storage, 'alice'), [{ keyType: 'posting', wif: 'new-posting-wif' }]);
    assert.deepEqual(storage.keys(), ['condenserLogin']);
  });
});
