import type { CacheBudget } from './cache-budget';
import {
  ReadDeadlineError,
  renderDeadline as installedRenderDeadline,
  settleWithin,
  type IRenderDeadlineSource
} from './render-deadline';
import { FAILOVER_BUDGET_MS } from './server-failover';

/**
 * Default deadline of one `load`: a few failover budgets, so a load making several reads, each
 * bounded by the budget, still fits.
 */
export const DEFAULT_LOAD_TIMEOUT_MS = 3 * FAILOVER_BUDGET_MS;

/** Rejects the callers of a `load` that did not settle within the cache's `loadTimeoutMs`. */
export class CacheLoadTimeoutError extends Error {
  constructor(
    readonly key: string,
    readonly timeoutMs: number
  ) {
    super(`Loading ${key} did not settle within ${timeoutMs} ms`);
    this.name = 'CacheLoadTimeoutError';
  }
}

/** Starts a timer; the returned function cancels it. */
export type TSetTimer = (callback: () => void, ms: number) => () => void;

const defaultSetTimer: TSetTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

export interface IStaleWhileRevalidateOptions<T> {
  /** How long a stored value is served without asking `load` again. */
  freshMs: number;
  /** How long past `freshMs` a value is still served while it is reloaded in the background. */
  staleMs: number;
  /**
   * Caps the summed `sizeOf` of the stored values, together with those of every other cache
   * sharing it; least recently used ones go first, whichever cache holds them.
   */
  budget: CacheBudget;
  sizeOf: (value: T) => number;
  /** Whether a loaded value may be stored (default: every one); a value it rejects only answers its own load. */
  cacheIf?: (value: T) => boolean;
  /** Called when a background reload failed and the stale value keeps being served. */
  onRevalidateError?: (error: unknown, key: string) => void;
  /**
   * How long one `load` may take (default `DEFAULT_LOAD_TIMEOUT_MS`). Past it the load is abandoned:
   * its callers get a `CacheLoadTimeoutError`, the next request starts a new load, and its result,
   * whenever it comes, is never stored.
   */
  loadTimeoutMs?: number;
  /**
   * Where a caller's server render takes its read deadline from (default: the installed one, see
   * `render-deadline.ts`). A caller waits for a load until its own deadline, then gets a
   * `ReadDeadlineError`; the load itself runs outside every render's deadline and on for the others.
   */
  renderDeadline?: IRenderDeadlineSource;
  /** Clock and timer, injectable for tests. */
  now?: () => number;
  setTimer?: TSetTimer;
}

interface IFlight<T> {
  generation: number;
  promise: Promise<T>;
}

interface IEntry<T> {
  value: T;
  freshUntil: number;
  staleUntil: number;
}

/**
 * In-process cache with stale-while-revalidate semantics and a size cap (its budget).
 *
 * Only values `load` resolved, and `cacheIf` accepts, are stored: a rejected load is never cached,
 * it reaches the caller when no servable value exists, and otherwise leaves the stale value in place
 * until it expires. A resolved value `cacheIf` rejects is handled the same way, except that it is
 * returned to the callers of that load instead of an error.
 * Concurrent loads of one key share a single `load` call, foreground or background, which is
 * abandoned once it has taken `loadTimeoutMs` (see there). Each caller stops waiting for it at its
 * own render's read deadline (see `renderDeadline`).
 */
export class StaleWhileRevalidateCache<T> {
  private readonly entries = new Map<string, IEntry<T>>();
  private readonly inFlight = new Map<string, IFlight<T>>();
  private generation = 0;
  private readonly now: () => number;
  private readonly setTimer: TSetTimer;
  private readonly loadTimeoutMs: number;
  private readonly renderDeadline: IRenderDeadlineSource;

  constructor(private readonly options: IStaleWhileRevalidateOptions<T>) {
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? defaultSetTimer;
    this.loadTimeoutMs = options.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
    this.renderDeadline = options.renderDeadline ?? installedRenderDeadline;
  }

  get(key: string, load: () => Promise<T>): Promise<T> {
    const entry = this.entries.get(key);
    const now = this.now();
    if (!entry || now >= entry.staleUntil) {
      // A render past its deadline starts no load: none of its reads may start any more.
      const deadline = this.renderDeadline.current();
      if (deadline?.aborted) return Promise.reject(new ReadDeadlineError(key));
      return settleWithin(this.load(key, load), deadline, key);
    }

    this.options.budget.touch(entry);
    if (now >= entry.freshUntil && !this.inFlight.has(key)) {
      this.load(key, load).catch((error) => this.options.onRevalidateError?.(error, key));
    }
    return Promise.resolve(entry.value);
  }

  private load(key: string, load: () => Promise<T>): Promise<T> {
    const pending = this.inFlight.get(key);
    if (pending) return pending.promise;

    // Only the key's current load may store or end its flight: an abandoned one must not overwrite
    // the value, or end the flight, of a load started after it.
    const generation = ++this.generation;
    const isCurrent = () => this.inFlight.get(key)?.generation === generation;
    const endFlight = () => {
      if (isCurrent()) this.inFlight.delete(key);
    };
    const loaded = this.renderDeadline.runOutside(load).then((value) => {
      if (isCurrent() && (this.options.cacheIf?.(value) ?? true)) this.store(key, value);
      return value;
    });
    const promise = new Promise<T>((resolve, reject) => {
      const cancel = this.setTimer(() => {
        endFlight();
        reject(new CacheLoadTimeoutError(key, this.loadTimeoutMs));
      }, this.loadTimeoutMs);
      loaded
        .finally(() => {
          cancel();
          endFlight();
        })
        .then(resolve, reject);
    });
    this.inFlight.set(key, { generation, promise });
    return promise;
  }

  private store(key: string, value: T): void {
    this.remove(key);
    const freshUntil = this.now() + this.options.freshMs;
    const entry: IEntry<T> = { value, freshUntil, staleUntil: freshUntil + this.options.staleMs };
    const evict = () => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    };
    if (this.options.budget.admit(entry, this.options.sizeOf(value), evict)) this.entries.set(key, entry);
  }

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.options.budget.release(entry);
  }
}
