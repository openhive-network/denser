import { getStorageItem, removeByPrefix, removeStorageItem, setStorageItem, StorageTTL } from '@ui/lib/storage-with-ttl';

/**
 * The key types safe storage held for an account when this device last read them. Reading them again
 * starts hb-auth's online client and wax (DR-005), which a page that only reads must not do, so the
 * header names these until the page reads them itself.
 */
const KEY_PREFIX = 'safeStorageKeyTypes-';

const storageKey = (username: string): string => `${KEY_PREFIX}${username}`;

const isKeyTypeList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((keyType) => typeof keyType === 'string');

/** Records the key types safe storage holds for `username`, as just read from it. */
export function rememberSafeStorageKeyTypes(username: string, keyTypes: readonly string[]): void {
  setStorageItem(storageKey(username), keyTypes, StorageTTL.SESSION);
}

/** The key types safe storage held for `username` when last read on this device; undefined when none were recorded. */
export function getRememberedSafeStorageKeyTypes(username: string): readonly string[] | undefined {
  const stored = getStorageItem<unknown>(storageKey(username));
  return isKeyTypeList(stored) ? stored : undefined;
}

/** Forgets the key types recorded for `username`, or for every account when none is given. */
export function forgetRememberedSafeStorageKeyTypes(username?: string): void {
  if (username === undefined) removeByPrefix(KEY_PREFIX);
  else removeStorageItem(storageKey(username));
}
