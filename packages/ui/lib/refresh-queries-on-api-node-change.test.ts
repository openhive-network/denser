import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

// The package's path aliases, and own-lists answers that count how often they are forgotten.
const OWN_LISTS_STUB =
  'data:text/javascript,export const forgetAllOwnLists = () => { globalThis.ownListsForgotten = (globalThis.ownListsForgotten ?? 0) + 1; };';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@transaction/lib/observer-lists') return { url: OWN_LISTS_STUB, shortCircuit: true };
    if (specifier === '@transaction/lib/api-node-switch')
      return nextResolve(new URL('../../transaction/lib/api-node-switch.ts', import.meta.url).href, context);
    return nextResolve(specifier, context);
  }
});

const { refreshQueriesOnApiNodeChange } = await import('./refresh-queries-on-api-node-change.ts');
const { announceApiNodeChoiceChange, announceApiNodeSwitch } = await import(
  '../../transaction/lib/api-node-switch.ts'
);

const FALLBACK = 'https://api.openhive.network';
const OTHER_FALLBACK = 'https://api.syncad.com';
const THIRD_NODE = 'https://api.hive.blog';

const ownListsForgotten = (): number => Reflect.get(globalThis, 'ownListsForgotten') ?? 0;

/** A query read from the node in use, kept fresh for good, as the app reads one; counts its reads. */
function freshForGood(client: QueryClient, key: string) {
  let reads = 0;
  const observer = new QueryObserver(client, {
    queryKey: [key],
    queryFn: async () => ++reads,
    staleTime: Infinity,
    retry: false
  });
  return { observer, reads: () => reads };
}

/** Counts the client's invalidateQueries calls from now on. */
function countInvalidations(client: QueryClient): () => number {
  let calls = 0;
  const invalidateQueries = client.invalidateQueries.bind(client);
  client.invalidateQueries = (...args) => {
    calls++;
    return invalidateQueries(...args);
  };
  return () => calls;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('refreshQueriesOnApiNodeChange', () => {
  let client: QueryClient;

  beforeEach(() => {
    client = new QueryClient();
    Reflect.set(globalThis, 'ownListsForgotten', 0);
  });

  it('refetches every active query after the browser switches node, not only failed ones', async () => {
    const active = freshForGood(client, 'authority');
    const unsubscribeObserver = active.observer.subscribe(() => {});
    await settled();
    assert.equal(active.reads(), 1);

    const unsubscribe = refreshQueriesOnApiNodeChange(client);
    announceApiNodeSwitch(FALLBACK);
    await settled();
    unsubscribe();
    unsubscribeObserver();

    assert.equal(active.reads(), 2);
    assert.equal(ownListsForgotten(), 1);
  });

  it('leaves an inactive query to be read again when it is next used', async () => {
    const inactive = freshForGood(client, 'balances');
    await client.fetchQuery({ queryKey: ['balances'], queryFn: async () => 'from the old node' });

    const unsubscribe = refreshQueriesOnApiNodeChange(client);
    announceApiNodeSwitch(FALLBACK);
    await settled();
    unsubscribe();

    assert.equal(inactive.reads(), 0);
    assert.equal(client.getQueryState(['balances'])?.isInvalidated, true);
    const unsubscribeObserver = inactive.observer.subscribe(() => {});
    await settled();
    unsubscribeObserver();
    assert.equal(inactive.reads(), 1);
  });

  it('refreshes once per node switched to, so a node that stays down does not loop', async () => {
    const active = freshForGood(client, 'feed');
    const unsubscribeObserver = active.observer.subscribe(() => {});
    await settled();

    const unsubscribe = refreshQueriesOnApiNodeChange(client);
    announceApiNodeSwitch(FALLBACK);
    await settled();
    announceApiNodeSwitch(FALLBACK);
    await settled();
    assert.equal(active.reads(), 2);

    announceApiNodeSwitch(OTHER_FALLBACK);
    await settled();
    unsubscribe();
    unsubscribeObserver();
    assert.equal(active.reads(), 3);
    assert.equal(ownListsForgotten(), 2);
  });

  it('refreshes once per API set while two chosen nodes stay down with different fallbacks', async () => {
    const active = freshForGood(client, 'feed');
    const unsubscribeObserver = active.observer.subscribe(() => {});
    await settled();

    const unsubscribe = refreshQueriesOnApiNodeChange(client);
    const invalidations = countInvalidations(client);
    for (let call = 0; call < 3; call++) {
      announceApiNodeSwitch(FALLBACK, { setId: 'bridge', selected: 'https://bridge.example' });
      announceApiNodeSwitch(OTHER_FALLBACK, { setId: 'hivesense', selected: 'https://hivesense.example' });
      await settled();
    }
    assert.equal(invalidations(), 2);

    announceApiNodeSwitch(THIRD_NODE, { setId: 'bridge', selected: 'https://bridge.example' });
    announceApiNodeSwitch(OTHER_FALLBACK, { setId: 'hivesense', selected: 'https://hivesense.example' });
    await settled();
    assert.equal(invalidations(), 3);

    announceApiNodeChoiceChange();
    announceApiNodeSwitch(THIRD_NODE, { setId: 'bridge', selected: 'https://bridge.example' });
    await settled();
    unsubscribe();
    unsubscribeObserver();
    assert.equal(invalidations(), 5);
    assert.equal(ownListsForgotten(), 5);
  });

  it('keeps the core switch apart from the API sets', async () => {
    const unsubscribe = refreshQueriesOnApiNodeChange(client);
    const invalidations = countInvalidations(client);
    announceApiNodeSwitch(FALLBACK);
    announceApiNodeSwitch(FALLBACK, { setId: 'bridge', selected: 'https://bridge.example' });
    announceApiNodeSwitch(FALLBACK);
    announceApiNodeSwitch(FALLBACK, { setId: 'bridge', selected: 'https://bridge.example' });
    await settled();
    unsubscribe();
    assert.equal(invalidations(), 2);
  });

  it('refetches every active query after the user chooses other nodes', async () => {
    const active = freshForGood(client, 'authority');
    const unsubscribeObserver = active.observer.subscribe(() => {});
    await settled();

    const unsubscribe = refreshQueriesOnApiNodeChange(client);
    announceApiNodeChoiceChange();
    await settled();
    unsubscribe();
    unsubscribeObserver();

    assert.equal(active.reads(), 2);
    assert.equal(ownListsForgotten(), 1);
  });

  it('stops once unsubscribed', async () => {
    const active = freshForGood(client, 'authority');
    const unsubscribeObserver = active.observer.subscribe(() => {});
    await settled();

    refreshQueriesOnApiNodeChange(client)();
    announceApiNodeSwitch(FALLBACK);
    announceApiNodeChoiceChange();
    await settled();
    unsubscribeObserver();

    assert.equal(active.reads(), 1);
    assert.equal(ownListsForgotten(), 0);
  });
});
