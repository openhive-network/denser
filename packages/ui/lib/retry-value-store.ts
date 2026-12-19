import { getItemsByPrefix, getStorageItem, removeStorageItem, setStorageItem } from '@ui/lib/storage-with-ttl';

/** Every kind of value `RetryValues` keeps is stored under a key starting with this, then its name. */
export const RETRY_VALUES_KEY_PREFIX = 'retry-values-';

/** Where kept values are stored, every tab of the app seeing them: `@ui/lib/storage-with-ttl`'s functions. */
export interface IRetryValueStore {
  get(key: string): unknown;
  set(key: string, value: unknown, ttl: number): void;
  remove(key: string): void;
  /** The keys stored that start with `prefix`. */
  keys(prefix: string): string[];
}

export const localRetryValueStore: IRetryValueStore = {
  get: (key) => getStorageItem<unknown>(key),
  set: (key, value, ttl) => setStorageItem(key, value, ttl),
  remove: (key) => removeStorageItem(key),
  keys: (prefix) => getItemsByPrefix<unknown>(prefix).map(({ key }) => key)
};

/** The release time of a stored entry, of any kind of value. */
function storedReleaseAt(entry: unknown): number | undefined {
  if (typeof entry !== 'object' || entry === null || !('releaseAt' in entry)) return undefined;
  return typeof entry.releaseAt === 'number' ? entry.releaseAt : undefined;
}

/** Stores `entries` under `key` until the last of them is released, or removes the key when there are none. */
export function writeEntries(store: IRetryValueStore, key: string, entries: Record<string, unknown>, now: number): void {
  const releases = Object.values(entries).flatMap((entry) => storedReleaseAt(entry) ?? []);
  if (releases.length === 0) {
    store.remove(key);
    return;
  }
  store.set(key, entries, Math.max(...releases) - now);
}

/**
 * Drops the values of every kind kept for `username`'s operations (scopes `${username}/...`): its sign-out,
 * after which they must not stay in the browser for the next person.
 */
export function forgetRetryValuesOf(
  username: string,
  { store = localRetryValueStore, now = Date.now }: { store?: IRetryValueStore; now?: () => number } = {}
): void {
  const accountPrefix = `${username}/`;
  for (const key of store.keys(RETRY_VALUES_KEY_PREFIX)) {
    const stored = store.get(key);
    if (typeof stored !== 'object' || stored === null) continue;
    const remaining = Object.entries(stored).filter(([scope]) => !scope.startsWith(accountPrefix));
    if (remaining.length !== Object.keys(stored).length) writeEntries(store, key, Object.fromEntries(remaining), now());
  }
}
