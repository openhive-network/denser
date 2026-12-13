import { getStorageItem, removeStorageItem, setStorageItem, StorageTTL } from '@ui/lib/storage-with-ttl';
import type { IBroadcastRecordStore, IUnconfirmedBroadcast } from './unconfirmed-broadcasts';

const KEY_PREFIX = 'unconfirmed-broadcasts-';

/** A recorded broadcast as stored: its ids, operations and expiration, never its signature. */
interface IStoredBroadcast {
  transactionId: string;
  transactionIds: string[];
  operations: string;
  expiration: string;
}

const isString = (value: unknown): value is string => typeof value === 'string';

/** `value` as a recorded broadcast, or null when it is not one: storage is any tab's, of any version. */
function parseStoredBroadcast(value: unknown): IUnconfirmedBroadcast | null {
  if (typeof value !== 'object' || value === null) return null;
  const { transactionId, transactionIds, operations, expiration }: Partial<Record<keyof IStoredBroadcast, unknown>> =
    value;
  if (!isString(transactionId) || !isString(operations) || !isString(expiration)) return null;
  if (!Array.isArray(transactionIds) || !transactionIds.every(isString)) return null;
  const expirationDate = new Date(expiration);
  if (Number.isNaN(expirationDate.getTime())) return null;
  return { transactionId, transactionIds, operations, expiration: expirationDate };
}

function toStored({ transactionId, transactionIds, operations, expiration }: IUnconfirmedBroadcast): IStoredBroadcast {
  return { transactionId, transactionIds: [...transactionIds], operations, expiration: expiration.toISOString() };
}

/**
 * The recorded broadcasts in the browser's local storage, one item per account, so a reload or another tab
 * of the app sees them until they settle.
 */
export const localBroadcastRecordStore: IBroadcastRecordStore = {
  read(account) {
    const stored = getStorageItem<unknown>(`${KEY_PREFIX}${account}`);
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((value) => parseStoredBroadcast(value) ?? []);
  },
  write(account, broadcasts) {
    const key = `${KEY_PREFIX}${account}`;
    if (broadcasts.length === 0) removeStorageItem(key);
    else setStorageItem(key, broadcasts.map(toStored), StorageTTL.SESSION);
  }
};
