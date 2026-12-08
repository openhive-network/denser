import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

// The shared packages' path aliases; the blog's own-lists answers are none of the wallet's concern.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@transaction/lib/observer-lists')
      return { url: 'data:text/javascript,export const forgetAllOwnLists = () => {};', shortCircuit: true };
    if (specifier === '@transaction/lib/api-node-switch')
      return nextResolve(new URL('../../../packages/transaction/lib/api-node-switch.ts', import.meta.url).href, context);
    return nextResolve(specifier, context);
  }
});

const { AUTHORITY_QUERY_OPTIONS, isReadingAuthority } = await import('./authority-query.ts');
const { refreshQueriesOnApiNodeChange } = await import(
  '../../../packages/ui/lib/refresh-queries-on-api-node-change.ts'
);
const { announceApiNodeChoiceChange, announceApiNodeSwitch } = await import(
  '../../../packages/transaction/lib/api-node-switch.ts'
);

const OLD_NODE = 'https://api.hive.blog';
const NEW_NODE = 'https://api.openhive.network';

const settled = () => new Promise((resolve) => setTimeout(resolve, 10));

/** The authority as the node in use answers it, with a read that resolves only when `answer` is called. */
function authorityNodes() {
  let node = OLD_NODE;
  const pending: (() => void)[] = [];
  const queryFn = () => new Promise<string>((resolve) => pending.push(() => resolve(`authority from ${node}`)));
  return {
    queryFn,
    switchTo: (next: string) => {
      node = next;
    },
    answer: () => pending.splice(0).forEach((resolve) => resolve()),
    reads: () => pending.length
  };
}

/** The Authorities page's read of the authority, as `useAuthorityOperations` makes it. */
function openAuthoritiesPage(client: QueryClient, queryFn: () => Promise<string>) {
  const observer = new QueryObserver(client, { queryKey: ['authority', 'alice'], queryFn, ...AUTHORITY_QUERY_OPTIONS });
  const close = observer.subscribe(() => {});
  return {
    data: () => observer.getCurrentResult().data,
    editable: () => !isReadingAuthority(observer.getCurrentResult()),
    close
  };
}

describe('the Authorities page across a change of API node', () => {
  let client: QueryClient;
  let unsubscribe: () => void;

  beforeEach(() => {
    client = new QueryClient();
    unsubscribe = refreshQueriesOnApiNodeChange(client);
  });

  it('reads the authority again from the new node before it can be edited, while open', async () => {
    const nodes = authorityNodes();
    const page = openAuthoritiesPage(client, nodes.queryFn);
    assert.equal(page.editable(), false);
    nodes.answer();
    await settled();
    assert.equal(page.data(), `authority from ${OLD_NODE}`);
    assert.equal(page.editable(), true);

    nodes.switchTo(NEW_NODE);
    announceApiNodeSwitch(NEW_NODE);
    await settled();
    assert.equal(page.editable(), false);
    assert.equal(nodes.reads(), 1);

    nodes.answer();
    await settled();
    assert.equal(page.data(), `authority from ${NEW_NODE}`);
    assert.equal(page.editable(), true);
    page.close();
    unsubscribe();
  });

  it('reads the authority again when opened after the user chose another node elsewhere', async () => {
    const nodes = authorityNodes();
    const first = openAuthoritiesPage(client, nodes.queryFn);
    nodes.answer();
    await settled();
    first.close();

    nodes.switchTo(NEW_NODE);
    announceApiNodeChoiceChange();
    await settled();
    const reopened = openAuthoritiesPage(client, nodes.queryFn);
    await settled();
    assert.equal(nodes.reads(), 1);
    assert.equal(reopened.editable(), false);

    nodes.answer();
    await settled();
    assert.equal(reopened.data(), `authority from ${NEW_NODE}`);
    assert.equal(reopened.editable(), true);
    reopened.close();
    unsubscribe();
  });

  it('keeps the copy read when reopened without a change of node', async () => {
    const nodes = authorityNodes();
    const first = openAuthoritiesPage(client, nodes.queryFn);
    nodes.answer();
    await settled();
    first.close();

    const reopened = openAuthoritiesPage(client, nodes.queryFn);
    await settled();
    assert.equal(nodes.reads(), 0);
    assert.equal(reopened.editable(), true);
    reopened.close();
    unsubscribe();
  });
});
