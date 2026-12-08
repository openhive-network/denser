import { describe, it } from 'mocha';
import { expect } from 'chai';
import { CacheBudget } from './cache-budget';
import {
  CacheLoadTimeoutError,
  DEFAULT_LOAD_TIMEOUT_MS,
  StaleWhileRevalidateCache
} from './stale-while-revalidate-cache';
import { FAILOVER_BUDGET_MS } from './server-failover';
import { isTransportError } from './wax-errors';

const KEY = 'trending';
const FRESH_MS = 30_000;
const STALE_MS = 30_000;
const TIMEOUT_MS = 10_000;

interface IDeferred {
  resolve: (value: string) => void;
  reject: (error: unknown) => void;
}

interface ITimer {
  at: number;
  callback: () => void;
  cancelled: boolean;
}

/** A cache whose loads settle only when the test settles them, on a fake clock and timer. */
// `null`: the cache's default timeout.
const setup = (loadTimeoutMs: number | null = TIMEOUT_MS) => {
  let clock = 0;
  const timers: ITimer[] = [];
  const loads: IDeferred[] = [];
  const revalidateErrors: unknown[] = [];
  const cache = new StaleWhileRevalidateCache<string>({
    freshMs: FRESH_MS,
    staleMs: STALE_MS,
    budget: new CacheBudget(1024 * 1024),
    sizeOf: (value) => value.length,
    onRevalidateError: (error) => revalidateErrors.push(error),
    loadTimeoutMs: loadTimeoutMs ?? undefined,
    now: () => clock,
    setTimer: (callback, ms) => {
      const timer = { at: clock + ms, callback, cancelled: false };
      timers.push(timer);
      return () => (timer.cancelled = true);
    }
  });
  const get = () =>
    cache.get(KEY, () => new Promise<string>((resolve, reject) => loads.push({ resolve, reject })));
  const advance = (ms: number) => {
    clock += ms;
    for (const timer of timers.splice(0)) {
      if (timer.cancelled) continue;
      if (timer.at <= clock) timer.callback();
      else timers.push(timer);
    }
  };
  const pendingTimers = () => timers.filter((timer) => !timer.cancelled);
  return { get, loads, revalidateErrors, advance, pendingTimers };
};

// Lets settled promises run their callbacks.
const flush = () => new Promise((resolve) => setImmediate(resolve));

const outcome = (promise: Promise<string>) =>
  promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error })
  );

describe('StaleWhileRevalidateCache load timeout', () => {
  it('defaults to a few failover budgets', () => {
    expect(DEFAULT_LOAD_TIMEOUT_MS).to.equal(3 * FAILOVER_BUDGET_MS);
    const { get, pendingTimers } = setup(null);
    void get();
    expect(pendingTimers()[0].at).to.equal(DEFAULT_LOAD_TIMEOUT_MS);
  });

  it('answers every waiter of a load that never settles with an error, then starts a fresh load', async () => {
    const { get, loads, advance } = setup();
    const waiters = [get(), get(), get(), get()].map(outcome);
    expect(loads).to.have.length(1);

    advance(TIMEOUT_MS);
    for (const result of await Promise.all(waiters)) {
      expect(result).to.have.property('error').that.is.instanceOf(CacheLoadTimeoutError);
    }

    const next = get();
    expect(loads).to.have.length(2);
    loads[1].resolve('posts#2');
    expect(await next).to.equal('posts#2');
  });

  it('is a transport error, so a server render answers 503 as on a failed read', async () => {
    const { get, advance } = setup();
    const waiter = outcome(get());
    advance(TIMEOUT_MS);
    const result = await waiter;
    expect('error' in result && isTransportError(result.error)).to.equal(true);
  });

  it('never stores a late result over the value of a later load', async () => {
    const { get, loads, advance } = setup();
    void outcome(get());
    advance(TIMEOUT_MS);
    await flush();

    const second = get();
    loads[1].resolve('posts#2');
    expect(await second).to.equal('posts#2');

    loads[0].resolve('posts#1');
    await flush();
    expect(await get()).to.equal('posts#2');
    expect(loads).to.have.length(2);
  });

  it('does not end the flight of a later load when the abandoned one settles', async () => {
    const { get, loads, advance } = setup();
    void outcome(get());
    advance(TIMEOUT_MS);
    await flush();

    const second = get();
    loads[0].resolve('posts#1');
    await flush();
    const third = get();
    expect(loads).to.have.length(2);
    loads[1].resolve('posts#2');
    expect(await Promise.all([second, third])).to.deep.equal(['posts#2', 'posts#2']);
  });

  it('keeps serving the stale value while a background reload never settles, and reloads after the timeout', async () => {
    const { get, loads, advance, revalidateErrors } = setup();
    const first = get();
    loads[0].resolve('posts#1');
    await first;

    advance(FRESH_MS);
    expect(await get()).to.equal('posts#1');
    expect(loads).to.have.length(2);
    expect(await get()).to.equal('posts#1');
    expect(loads).to.have.length(2);

    advance(TIMEOUT_MS);
    await flush();
    expect(revalidateErrors).to.have.length(1);
    expect(revalidateErrors[0]).to.be.instanceOf(CacheLoadTimeoutError);

    expect(await get()).to.equal('posts#1');
    expect(loads).to.have.length(3);
    loads[2].resolve('posts#3');
    await flush();
    expect(await get()).to.equal('posts#3');
  });

  it('cancels the deadline of a load that settles in time', async () => {
    const { get, loads, advance, pendingTimers } = setup();
    const first = get();
    loads[0].resolve('posts#1');
    expect(await first).to.equal('posts#1');
    expect(pendingTimers()).to.have.length(0);

    advance(TIMEOUT_MS);
    expect(await get()).to.equal('posts#1');
    expect(loads).to.have.length(1);
  });
});
