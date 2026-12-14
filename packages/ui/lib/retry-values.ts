import { subscribeToBroadcastSettlement } from '@hive/transaction/lib/broadcast-settlement';
import { isDuplicateIdRefusal } from '@hive/transaction/lib/duplicate-id-refusal';
import { EarlierBroadcastPendingError } from '@hive/transaction/lib/unconfirmed-broadcasts';
import { getStorageItem, removeStorageItem, setStorageItem, StorageTTL } from '@ui/lib/storage-with-ttl';

const KEY_PREFIX = 'retry-values-';

/**
 * How long a value is kept while no transaction sent with it is known: a draw whose attempt has not failed
 * yet, a signer refusal, a wallet (HiveAuth) that broadcast and failed naming no transaction. As long as the
 * broadcast records are, so a value whose attempt was cut short by a reload does not stay forever.
 */
const UNBOUND_RETENTION_MS = StorageTTL.SESSION;

/** hived refuses an expiration further than this past its head block: no transaction outlives it. */
const MAX_TRANSACTION_LIFETIME_MS = 60 * 60_000;

/** Past its expiration, how long a transaction is still taken to apply: the browser's clock may run ahead of the chain's. */
const EXPIRATION_MARGIN_MS = 5 * 60_000;

/** A value as kept: its scope's attempt, and the transaction last sent with it that may still apply. */
interface IKeptValue<T> {
  value: T;
  transactionId?: string;
  /** Past this (milliseconds since the epoch), no attempt made with it can apply any more. */
  releaseAt: number;
}

type KeptValues<T> = Record<string, IKeptValue<T>>;

/** Where kept values are stored, every tab of the app seeing them: `@ui/lib/storage-with-ttl`'s functions. */
export interface IRetryValueStore {
  get(key: string): unknown;
  set(key: string, value: unknown, ttl: number): void;
  remove(key: string): void;
}

const localRetryValueStore: IRetryValueStore = {
  get: (key) => getStorageItem<unknown>(key),
  set: (key, value, ttl) => setStorageItem(key, value, ttl),
  remove: (key) => removeStorageItem(key)
};

/** The id of the transaction a failed attempt sent, or found sent earlier, when it names one. */
function sentTransactionId(error: unknown): string | undefined {
  if (error instanceof Error && 'transactionId' in error && typeof error.transactionId === 'string') {
    return error.transactionId;
  }
  return undefined;
}

/** The expiration of the transaction a failed attempt sent, when it names one. */
function sentExpiration(error: unknown): Date | undefined {
  if (error instanceof Error && 'expiration' in error && error.expiration instanceof Date) {
    return error.expiration;
  }
  return undefined;
}

export interface IRetryValuesOptions<T> {
  /** Names these values in storage: one name per kind of value. */
  name: string;
  /** True for a stored value of type `T`: storage is any tab's, of any version. */
  isValue: (value: unknown) => value is T;
  store?: IRetryValueStore;
  now?: () => number;
}

/**
 * Values an operation's attempt draws (a request id, an order id and expiration, a memo's ciphertext), kept
 * per scope (the account and the operation) in local storage, beside the broadcast records, so a retry
 * repeats the same operation however often the form that draws them is closed and remounted, the page
 * reloaded or the operation entered in another tab: a broadcast that may still apply is then sent again as
 * the same transaction, or held back, and cannot apply twice. A value is released once its attempt can no
 * longer apply: on success (`release`), when a retry finds the earlier transaction applied or the chain
 * refuses the id as used (`failed`), when the chain tells how that transaction settled, even when it cannot
 * tell (`unknown`), and at the latest past that transaction's expiration. The next attempt then draws anew.
 */
export class RetryValues<T> {
  private readonly key: string;
  private readonly isValue: (value: unknown) => value is T;
  private readonly store: IRetryValueStore;
  private readonly now: () => number;

  constructor({ name, isValue, store = localRetryValueStore, now = Date.now }: IRetryValuesOptions<T>) {
    this.key = `${KEY_PREFIX}${name}`;
    this.isValue = isValue;
    this.store = store;
    this.now = now;
    subscribeToBroadcastSettlement(({ transactionId }) => {
      const kept = this.read();
      const remaining = Object.entries(kept).filter(([, entry]) => entry.transactionId !== transactionId);
      if (remaining.length !== Object.keys(kept).length) this.write(Object.fromEntries(remaining));
    });
  }

  /** The value kept for `scope`, else one `draw` gives, kept until released. */
  take(scope: string, draw: () => T): T {
    const kept = this.read()[scope];
    if (kept) return kept.value;
    const value = draw();
    this.keep(scope, value);
    return value;
  }

  /** The value kept for `scope`, if any. */
  peek(scope: string): T | undefined {
    return this.read()[scope]?.value;
  }

  /** Keeps `value` for `scope`, drawn outside `take` (asynchronously). */
  keep(scope: string, value: T): void {
    this.update(scope, { value, releaseAt: this.now() + UNBOUND_RETENTION_MS });
  }

  /** Drops the value kept for `scope`: its attempt succeeded. */
  release(scope: string): void {
    this.update(scope, undefined);
  }

  /**
   * Tells how `scope`'s attempt failed: an earlier transaction found applied, or the chain refusing the id
   * as used, releases the value; one sent that may still apply keeps it until the chain tells how that
   * transaction settled, or its expiration has passed.
   */
  failed(scope: string, error: unknown): void {
    if ((error instanceof EarlierBroadcastPendingError && error.state === 'applied') || isDuplicateIdRefusal(error)) {
      this.release(scope);
      return;
    }
    const kept = this.read()[scope];
    const transactionId = sentTransactionId(error);
    if (!kept || !transactionId) return;
    // A wallet that broadcast itself (HiveAuth) does not tell its transaction's expiration
    const expiresAt = sentExpiration(error)?.getTime() ?? this.now() + MAX_TRANSACTION_LIFETIME_MS;
    this.update(scope, { value: kept.value, transactionId, releaseAt: expiresAt + EXPIRATION_MARGIN_MS });
  }

  /** The values kept, without those released by time or not of type `T`. */
  private read(): KeptValues<T> {
    const stored = this.store.get(this.key);
    if (typeof stored !== 'object' || stored === null) return {};
    const now = this.now();
    const kept: KeptValues<T> = {};
    for (const [scope, entry] of Object.entries(stored)) {
      const parsed = this.parse(entry);
      if (parsed && parsed.releaseAt > now) kept[scope] = parsed;
    }
    return kept;
  }

  private parse(entry: unknown): IKeptValue<T> | null {
    if (typeof entry !== 'object' || entry === null) return null;
    const { value, transactionId, releaseAt }: Partial<Record<keyof IKeptValue<T>, unknown>> = entry;
    if (!this.isValue(value) || typeof releaseAt !== 'number') return null;
    if (transactionId !== undefined && typeof transactionId !== 'string') return null;
    return transactionId === undefined ? { value, releaseAt } : { value, transactionId, releaseAt };
  }

  private update(scope: string, entry: IKeptValue<T> | undefined): void {
    const kept = this.read();
    if (entry) kept[scope] = entry;
    else delete kept[scope];
    this.write(kept);
  }

  private write(kept: KeptValues<T>): void {
    const entries = Object.values(kept);
    if (entries.length === 0) {
      this.store.remove(this.key);
      return;
    }
    const lastRelease = Math.max(...entries.map(({ releaseAt }) => releaseAt));
    this.store.set(this.key, kept, lastRelease - this.now());
  }
}
