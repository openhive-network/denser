import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, it } from 'mocha';
import { expect } from 'chai';
import { CacheBudget } from './cache-budget';
import { ReadDeadlineError, type IRenderDeadlineSource } from './render-deadline';
import { StaleWhileRevalidateCache } from './stale-while-revalidate-cache';
import { isTransportError } from './wax-errors';

const KEY = 'trending';

/**
 * A cache whose one load settles only when the test settles it, and requests that each run with a
 * read deadline of their own, as the server's renders do.
 */
const setup = () => {
  const requests = new AsyncLocalStorage<AbortSignal | undefined>();
  const source: IRenderDeadlineSource = {
    current: () => requests.getStore(),
    runOutside: (fn) => requests.run(undefined, fn)
  };
  let loads = 0;
  const deadlinesSeenByLoads: Array<AbortSignal | undefined> = [];
  let settleLoad: (value: string) => void = () => {};
  const cache = new StaleWhileRevalidateCache<string>({
    freshMs: 30_000,
    staleMs: 30_000,
    budget: new CacheBudget(1024 * 1024),
    sizeOf: (value) => value.length,
    renderDeadline: source
  });
  const load = () => {
    loads += 1;
    deadlinesSeenByLoads.push(source.current());
    return new Promise<string>((resolve) => (settleLoad = resolve));
  };
  const getAs = (deadline: AbortSignal | undefined) =>
    requests.run(deadline, () => cache.get(KEY, load)).catch((error: unknown) => error);
  return { getAs, loads: () => loads, deadlinesSeenByLoads, settle: (value: string) => settleLoad(value) };
};

describe('StaleWhileRevalidateCache and render read deadlines', () => {
  it('stops waiting for a shared load at the caller\'s deadline, while the load serves the others', async () => {
    const { getAs, loads, deadlinesSeenByLoads, settle } = setup();
    const early = new AbortController();

    const first = getAs(early.signal);
    const second = getAs(new AbortController().signal);
    early.abort();

    const error = await first;
    expect(error).to.be.instanceOf(ReadDeadlineError).with.property('label', KEY);
    expect(isTransportError(error)).to.equal(true);

    settle('feed');
    expect(await second).to.equal('feed');
    expect(await getAs(undefined)).to.equal('feed');
    expect(loads()).to.equal(1);
    // The shared load ran outside the deadline of the request that started it.
    expect(deadlinesSeenByLoads).to.deep.equal([undefined]);
  });

  it('starts no load for a request whose deadline has passed', async () => {
    const { getAs, loads } = setup();
    const passed = new AbortController();
    passed.abort();

    expect(await getAs(passed.signal)).to.be.instanceOf(ReadDeadlineError);
    expect(loads()).to.equal(0);
  });
});
