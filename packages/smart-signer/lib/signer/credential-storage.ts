/**
 * Storage keys of the credentials signers keep for an account (HiveAuth tokens, Google Drive tokens,
 * and WIF keys earlier versions, Condenser among them, stored in plaintext), so several signed-in
 * accounts of one login method each keep their own.
 */

const WIF_KEY_PREFIX = 'wif.';
/** The key types a WIF session signs with; the owner key is never stored */
const WIF_KEY_TYPES = ['posting', 'active'];
const LEGACY_HIVEAUTH_KEY = 'hiveAuthData';
const LEGACY_GOOGLE_REFRESH_TOKEN_KEY = 'google_refresh_token';
const LEGACY_GOOGLE_ENCRYPTION_KEY_WIF_KEY = 'gdrive_encryption_key_wif';
const LEGACY_KEYS = [LEGACY_HIVEAUTH_KEY, LEGACY_GOOGLE_REFRESH_TOKEN_KEY, LEGACY_GOOGLE_ENCRYPTION_KEY_WIF_KEY];
/** Condenser's own entries of its saved login, `autopost2` with the posting key in plaintext */
export const CONDENSER_LOGIN_KEYS = ['autopost2', 'autopost', 'saveLogin'];
/** The login taken over from them (`storeCondenserLogin`) */
const KEPT_CONDENSER_LOGIN_KEY = 'condenserLogin';

/** Per-account credential, and the single entry all accounts shared before it was per account. */
export interface CredentialKey {
  key: string;
  legacyKey: string;
}

export function wifCredentialKey(username: string, keyType: string): string {
  return `${WIF_KEY_PREFIX}${username}@${keyType}`;
}

/**
 * The key types the WIF key stored as `username`'s `keyType` key is stored as, `keyType` among
 * them: more than one for an account using one key pair for several. None when no key is stored.
 */
export function storedWifKeyTypes(storage: Storage, username: string, keyType: string): string[] {
  const wif = storage.getItem(wifCredentialKey(username, keyType));
  if (wif === null) return [];
  return WIF_KEY_TYPES.filter((type) => storage.getItem(wifCredentialKey(username, type)) === wif);
}

/** A WIF key stored in plaintext: by an earlier version, before keys were kept in safe storage only, or by Condenser */
export interface StoredWifKey {
  keyType: string;
  wif: string;
}

/** The WIF keys stored in plaintext for `username`, that of a login kept from Condenser among them, posting first. */
export function storedWifKeys(storage: Storage, username: string): StoredWifKey[] {
  const keys: StoredWifKey[] = [];
  for (const keyType of WIF_KEY_TYPES) {
    const wif =
      parseStoredWif(storage.getItem(wifCredentialKey(username, keyType))) || keptCondenserWif(storage, username, keyType);
    if (wif) keys.push({ keyType, wif });
  }
  return keys;
}

function parseJson(stored: string | null): unknown {
  if (!stored) return null;
  try {
    return JSON.parse(stored);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** The WIF key in a stored entry (JSON text); null for none, or for an entry that is not one */
export function parseStoredWif(stored: string | null): string | null {
  const wif = parseJson(stored);
  return typeof wif === 'string' && wif ? wif : null;
}

/** Remove the plaintext WIF keys of `keyTypes` stored for `username`. */
export function removeStoredWifKeys(storage: Storage, username: string, keyTypes: readonly string[]): void {
  for (const keyType of keyTypes) storage.removeItem(wifCredentialKey(username, keyType));
  if (keyTypes.includes('posting')) removeCondenserLoginOf(storage, username);
}

/** Remove every WIF key stored in plaintext for `username`, of any role. */
export function forgetStoredWifKeys(storage: Storage, username: string): void {
  const wifPrefix = wifCredentialKey(username, '');
  for (const key of storageKeys(storage)) {
    if (key.startsWith(wifPrefix)) storage.removeItem(key);
  }
  removeCondenserLoginOf(storage, username);
}

/** The accounts a WIF key is stored in plaintext for, as `storedWifKeys` reads them. */
export function storedWifKeyOwners(storage: Storage): string[] {
  const owners = new Set<string>();
  for (const key of storageKeys(storage)) {
    const separator = key.lastIndexOf('@');
    if (!key.startsWith(WIF_KEY_PREFIX) || separator <= WIF_KEY_PREFIX.length) continue;
    const username = key.slice(WIF_KEY_PREFIX.length, separator);
    if (storedWifKeys(storage, username).length) owners.add(username);
  }
  const condenserLogin = keptCondenserLogin(storage);
  if (condenserLogin?.postingWif) owners.add(condenserLogin.username);
  return [...owners];
}

/** A login Condenser had saved: the posting key, '' when it kept none, and whether it signed in by Keychain */
export interface CondenserLoginData {
  username: string;
  postingWif: string;
  loginWithKeychain: boolean;
}

/**
 * Keep the login Condenser had saved, its posting key in plaintext as Condenser had it, which may be the
 * user's only copy, until they signed in (`adoptCondenserLogin`) or gave it up. Meanwhile the key counts as
 * one stored in plaintext for the account (`storedWifKeys`): signing out asks about it and removes it. Only
 * one login is kept: the key of another account's, still unanswered, stays stored as that account's.
 *
 * @throws when the storage is full
 */
export function storeCondenserLogin(storage: Storage, { username, postingWif, loginWithKeychain }: CondenserLoginData): void {
  const kept = keptCondenserLogin(storage);
  if (kept && kept.username !== username) adoptCondenserLogin(storage, kept.username);
  storage.setItem(KEPT_CONDENSER_LOGIN_KEY, JSON.stringify({ username, postingWif, loginWithKeychain }));
}

function isCondenserLogin(value: unknown): value is CondenserLoginData {
  return (
    typeof value === 'object' &&
    value !== null &&
    'username' in value &&
    typeof value.username === 'string' &&
    'postingWif' in value &&
    typeof value.postingWif === 'string' &&
    'loginWithKeychain' in value &&
    typeof value.loginWithKeychain === 'boolean'
  );
}

/** The login kept from Condenser (`storeCondenserLogin`); null for none */
export function keptCondenserLogin(storage: Storage): CondenserLoginData | null {
  const login = parseJson(storage.getItem(KEPT_CONDENSER_LOGIN_KEY));
  return isCondenserLogin(login) ? login : null;
}

/** The key of a login kept from Condenser when it is `username`'s `keyType` key */
function keptCondenserWif(storage: Storage, username: string, keyType: string): string | null {
  if (keyType !== 'posting') return null;
  const login = keptCondenserLogin(storage);
  return login?.username === username ? login.postingWif : null;
}

/** Remove the login kept from Condenser when it is `username`'s */
export function removeCondenserLoginOf(storage: Storage, username: string): void {
  if (keptCondenserLogin(storage)?.username === username) storage.removeItem(KEPT_CONDENSER_LOGIN_KEY);
}

/**
 * Remove the login kept from Condenser, when it is `username`'s, once they signed in, with it or another
 * way. Its key, unless forgotten meanwhile, stays stored in plaintext as the account's posting key, as
 * earlier versions stored it, for a WIF session to sign with until the user moves it into safe storage or
 * forgets it, as they are asked to (`protectStoredKeys`).
 */
export function adoptCondenserLogin(storage: Storage, username: string): void {
  const login = keptCondenserLogin(storage);
  if (login?.username !== username) return;
  if (login.postingWif) storage.setItem(wifCredentialKey(username, 'posting'), JSON.stringify(login.postingWif));
  removeCondenserLoginOf(storage, username);
}

export function hiveAuthCredentialKey(username: string): CredentialKey {
  return { key: `${LEGACY_HIVEAUTH_KEY}.${username}`, legacyKey: LEGACY_HIVEAUTH_KEY };
}

export function googleRefreshTokenCredentialKey(username: string): CredentialKey {
  return { key: `${LEGACY_GOOGLE_REFRESH_TOKEN_KEY}.${username}`, legacyKey: LEGACY_GOOGLE_REFRESH_TOKEN_KEY };
}

/**
 * Remove the Google Drive wallet encryption keys earlier versions stored, of every account and the
 * entry they all shared: the key now lives in the page's memory only (tab-credentials.ts).
 */
export function clearStoredDriveEncryptionKeys(storage: Storage): void {
  for (const key of storageKeys(storage)) {
    if (isDriveEncryptionKey(key)) storage.removeItem(key);
  }
}

function isDriveEncryptionKey(key: string): boolean {
  return key === LEGACY_GOOGLE_ENCRYPTION_KEY_WIF_KEY || key.startsWith(`${LEGACY_GOOGLE_ENCRYPTION_KEY_WIF_KEY}.`);
}

/**
 * Read the credential stored under `key`. When there is none, the shared legacy entry is moved
 * under `key` and returned if `isLegacyOwner` says it belongs to this account; otherwise it stays
 * for the account it belongs to, and null is returned.
 */
export function readCredential(
  storage: Storage,
  { key, legacyKey }: CredentialKey,
  isLegacyOwner: (legacyValue: string) => boolean
): string | null {
  const value = storage.getItem(key);
  if (value !== null) return value;
  const legacyValue = storage.getItem(legacyKey);
  if (legacyValue === null || !isLegacyOwner(legacyValue)) return null;
  storage.setItem(key, legacyValue);
  storage.removeItem(legacyKey);
  return legacyValue;
}

function storageKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null) keys.push(key);
  }
  return keys;
}

/** Remove the HiveAuth and Google Drive data stored for `username`, which a new sign-in gets again. */
export function clearAccountTokens(storage: Storage, username: string): void {
  storage.removeItem(hiveAuthCredentialKey(username).key);
  storage.removeItem(googleRefreshTokenCredentialKey(username).key);
  storage.removeItem(`${LEGACY_GOOGLE_ENCRYPTION_KEY_WIF_KEY}.${username}`);
}

/** Remove every credential stored for `username`: its WIF keys of every role, HiveAuth and Google Drive data. */
export function clearAccountCredentials(storage: Storage, username: string): void {
  clearAccountTokens(storage, username);
  forgetStoredWifKeys(storage, username);
}

/** Remove the credentials of every account, the legacy entries shared by all of them and any login of Condenser's. */
export function clearAllCredentials(storage: Storage): void {
  for (const key of [...CONDENSER_LOGIN_KEYS, KEPT_CONDENSER_LOGIN_KEY]) storage.removeItem(key);
  for (const key of storageKeys(storage)) {
    const isCredential =
      key.startsWith(WIF_KEY_PREFIX) ||
      LEGACY_KEYS.some((legacyKey) => key === legacyKey || key.startsWith(`${legacyKey}.`));
    if (isCredential) storage.removeItem(key);
  }
}
