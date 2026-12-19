import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The package's path aliases; the error class is restated, as its module's parameter properties need a transform.
const EARLIER_BROADCAST_ERROR = `export class EarlierBroadcastPendingError extends Error {
  constructor(transactionId, state, expiration) {
    super('earlier'); this.transactionId = transactionId; this.state = state; this.expiration = expiration;
  }
}`;
// Each test gives its own store: local storage is the browser's.
const UNUSED_STORAGE = `export const getStorageItem = () => null, setStorageItem = () => {}, removeStorageItem = () => {};
export const getItemsByPrefix = () => [];`;
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@hive/transaction/lib/unconfirmed-broadcasts')
      return { url: dataModule(EARLIER_BROADCAST_ERROR), shortCircuit: true };
    if (specifier === '@ui/lib/storage-with-ttl') return { url: dataModule(UNUSED_STORAGE), shortCircuit: true };
    if (specifier === '@ui/lib/retry-value-store')
      return nextResolve(new URL('./retry-value-store.ts', import.meta.url).href, context);
    if (specifier === '@smart-signer/lib/hiveauth/hiveauth-error')
      return nextResolve(new URL('../../smart-signer/lib/hiveauth/hiveauth-error.ts', import.meta.url).href, context);
    if (specifier.startsWith('@hive/transaction/lib/'))
      return nextResolve(
        new URL(`../../transaction/lib/${specifier.slice('@hive/transaction/lib/'.length)}.ts`, import.meta.url).href,
        context
      );
    return nextResolve(specifier, context);
  }
});

const { RetryValues } = await import('./retry-values.ts');
const { forgetRetryValuesOf } = await import('./retry-value-store.ts');
const { HiveAuthError } = await import('@smart-signer/lib/hiveauth/hiveauth-error');
const { EarlierBroadcastPendingError } = await import('@hive/transaction/lib/unconfirmed-broadcasts');
const { notifyBroadcastSettled } = await import('../../transaction/lib/broadcast-settlement.ts');

const SCOPE = 'alice/withdrawHive';
const NOW = Date.parse('2026-12-14T12:00:00Z');
const MINUTE = 60_000;

/** A failure after the transaction was sent, as `TransactionNotConfirmedError` reports it. */
class SentTransactionError extends Error {
  readonly transactionId: string;
  readonly expiration?: Date;

  constructor(transactionId: string, expiration?: Date) {
    super(`Transaction ${transactionId} was broadcast but not seen in a block in time`);
    this.transactionId = transactionId;
    this.expiration = expiration;
  }
}

const UNIQUENESS_VIOLATION =
  'could not insert object, most likely a uniqueness constraint was violated inside index holding types';

/** An order id or request id refused as already used, as a wallet app reports it: naming no transaction. */
const duplicateIdRefusal = () => new Error('The wallet failed', { cause: new Error(UNIQUENESS_VIOLATION) });

/** A node's answer to a sent transaction refusing its id as used, as `BroadcastFailedError` reports it. */
class SentDuplicateIdRefusal extends SentTransactionError {
  constructor(transactionId: string, expiration?: Date) {
    super(transactionId, expiration);
    this.message = `Broadcast of transaction ${transactionId} failed: ${UNIQUENESS_VIOLATION}`;
    this.cause = new Error(UNIQUENESS_VIOLATION);
  }
}

function counter() {
  let drawn = 0;
  return () => ++drawn;
}

/** Local storage as every tab and reload of one browser sees it, and its clock. */
function browser() {
  const items = new Map<string, unknown>();
  const clock = { now: NOW };
  const store = {
    get: (key: string) => (items.has(key) ? JSON.parse(JSON.stringify(items.get(key))) : null),
    set: (key: string, value: unknown) => items.set(key, value),
    remove: (key: string) => items.delete(key),
    keys: (prefix: string) => [...items.keys()].filter((key) => key.startsWith(prefix))
  };
  /** The values one page of the browser keeps: a new one is a reload or another tab. */
  const page = (name = 'request-ids') =>
    new RetryValues<number>({
      name,
      isValue: (value): value is number => typeof value === 'number',
      store,
      now: () => clock.now
    });
  return { items, clock, store, page };
}

describe('RetryValues', () => {
  it('keeps the drawn value per scope until it is released', () => {
    const values = browser().page();
    const draw = counter();
    assert.equal(values.take(SCOPE, draw), 1);
    assert.equal(values.take(SCOPE, draw), 1);
    assert.equal(values.take('bob/withdrawHive', draw), 2);
    assert.equal(values.take('alice/withdrawHiveDollars', draw), 3);
    values.release(SCOPE);
    assert.equal(values.take(SCOPE, draw), 4);
    assert.equal(values.take('bob/withdrawHive', draw), 2);
  });

  it('keeps a value given outside take, and peeks without drawing', () => {
    const values = browser().page();
    assert.equal(values.peek(SCOPE), undefined);
    values.keep(SCOPE, 7);
    assert.equal(values.peek(SCOPE), 7);
    assert.equal(
      values.take(SCOPE, () => 8),
      7
    );
  });

  it('keeps the value across a reload and in another tab, until its attempt settles', () => {
    const { page } = browser();
    const draw = counter();
    const first = page();
    first.take(SCOPE, draw);
    first.failed(SCOPE, new SentTransactionError('aa', new Date(NOW + MINUTE)));
    const reloaded = page();
    assert.equal(reloaded.take(SCOPE, draw), 1);
    assert.equal(page().peek(SCOPE), 1);
    assert.equal(page('order-terms').peek(SCOPE), undefined);
    notifyBroadcastSettled({ transactionId: 'aa', settlement: 'expired' });
    assert.equal(page().take(SCOPE, draw), 2);
  });

  it('drops a stored value that is not of its type', () => {
    const { items, page } = browser();
    items.set('retry-values-request-ids', { [SCOPE]: { value: 'text', releaseAt: NOW + MINUTE } });
    assert.equal(page().take(SCOPE, counter()), 1);
  });

  it('releases the value when a retry finds the earlier transaction applied', () => {
    const values = browser().page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new EarlierBroadcastPendingError('aa', 'applied', new Date(NOW)));
    assert.equal(values.take(SCOPE, draw), 2);
  });

  it('releases the value when its id is refused as used, naming no transaction', () => {
    const values = browser().page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentTransactionError('aa', new Date(NOW + MINUTE)));
    values.failed(SCOPE, duplicateIdRefusal());
    assert.equal(values.take(SCOPE, draw), 2);
  });

  it("keeps the value bound to a sent transaction a node answered with the chain's id refusal", () => {
    const { page } = browser();
    const values = page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentDuplicateIdRefusal('aa', new Date(NOW + MINUTE)));
    assert.equal(page().take(SCOPE, draw), 1);
    notifyBroadcastSettled({ transactionId: 'aa', settlement: 'applied' });
    assert.equal(page().take(SCOPE, draw), 2);
  });

  it('keeps the value bound to the earlier transaction when a resend is refused its id as used', () => {
    const { clock, page } = browser();
    const values = page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentTransactionError('aa', new Date(NOW + MINUTE)));
    values.failed(SCOPE, new SentDuplicateIdRefusal('bb', new Date(NOW + 30 * MINUTE)));
    notifyBroadcastSettled({ transactionId: 'bb', settlement: 'expired' });
    assert.equal(values.take(SCOPE, draw), 1);
    clock.now = NOW + 7 * MINUTE;
    assert.equal(values.take(SCOPE, draw), 2);
  });

  it('keeps the value while the earlier transaction may still apply, or nothing was sent', () => {
    const values = browser().page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new EarlierBroadcastPendingError('aa', 'may_still_apply', new Date(NOW + MINUTE)));
    values.failed(SCOPE, new Error('The signer refused'));
    values.failed(SCOPE, new SentTransactionError('bb'));
    assert.equal(values.take(SCOPE, draw), 1);
  });

  for (const settlement of ['applied', 'expired', 'unknown'] as const) {
    it(`releases the value once the chain tells its transaction ${settlement}`, () => {
      const values = browser().page();
      const draw = counter();
      values.take(SCOPE, draw);
      values.take('alice/withdrawHiveDollars', draw);
      values.failed(SCOPE, new SentTransactionError('cc'));
      values.failed('alice/withdrawHiveDollars', new SentTransactionError('dd'));
      notifyBroadcastSettled({ transactionId: 'cc', settlement });
      assert.equal(values.take(SCOPE, draw), 3);
      assert.equal(values.take('alice/withdrawHiveDollars', draw), 2);
    });
  }

  it('releases an order id whose transaction the chain no longer tells about (too_old), so the next order draws anew', () => {
    const { page } = browser();
    const orders = page('order-terms');
    const draw = counter();
    orders.take('alice/buy', draw);
    orders.failed('alice/buy', new SentTransactionError('ee', new Date(NOW + MINUTE)));
    // The settle loop reports a `too_old` answer as unknown
    notifyBroadcastSettled({ transactionId: 'ee', settlement: 'unknown' });
    assert.equal(page('order-terms').take('alice/buy', draw), 2);
  });

  it("releases the value past its transaction's expiration, though nothing told how it settled", () => {
    const { clock, page } = browser();
    const values = page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentTransactionError('ff', new Date(NOW + MINUTE)));
    clock.now = NOW + 5 * MINUTE;
    assert.equal(values.take(SCOPE, draw), 1);
    clock.now = NOW + 7 * MINUTE;
    assert.equal(values.take(SCOPE, draw), 2);
  });

  it("releases the value of a wallet's broadcast, of unknown expiration, once no transaction can outlive it", () => {
    const { clock, page } = browser();
    const values = page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentTransactionError('gg'));
    clock.now = NOW + 60 * MINUTE;
    assert.equal(values.take(SCOPE, draw), 1);
    clock.now = NOW + 66 * MINUTE;
    assert.equal(values.take(SCOPE, draw), 2);
  });

  it('follows the transaction of the last attempt sent', () => {
    const values = browser().page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentTransactionError('hh'));
    values.failed(SCOPE, new SentTransactionError('ii'));
    notifyBroadcastSettled({ transactionId: 'hh', settlement: 'expired' });
    assert.equal(values.take(SCOPE, draw), 1);
    notifyBroadcastSettled({ transactionId: 'ii', settlement: 'expired' });
    assert.equal(values.take(SCOPE, draw), 2);
  });

  it('releases a value no transaction is known to have been sent with once none built from it can apply', () => {
    const { clock, page } = browser();
    const values = page();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new Error('The signer refused'));
    clock.now = NOW + 64 * MINUTE;
    assert.equal(page().take(SCOPE, draw), 1);
    clock.now = NOW + 64 * MINUTE + 66 * MINUTE;
    assert.equal(page().take(SCOPE, draw), 2);
  });

  it('renews a kept value until a transaction is sent with it, then keeps it as sent', () => {
    const values = browser().page();
    const draw = counter();
    const renew = (kept: number) => kept + 100;
    assert.equal(values.take(SCOPE, draw, renew), 1);
    assert.equal(values.take(SCOPE, draw, renew), 101);
    values.failed(SCOPE, new SentTransactionError('jj', new Date(NOW + MINUTE)));
    assert.equal(values.take(SCOPE, draw, renew), 101);
  });

  it('keeps the value of a HiveAuth wallet that may have broadcast until its transaction can no longer apply', () => {
    const { clock, page } = browser();
    const values = page();
    const draw = counter();
    values.take(SCOPE, draw);
    clock.now = NOW + 30 * MINUTE;
    values.failed(SCOPE, new HiveAuthError('failed', 'the relay connection was lost'));
    clock.now = NOW + 94 * MINUTE;
    assert.equal(page().peek(SCOPE), 1);
    clock.now = NOW + 96 * MINUTE;
    assert.equal(page().peek(SCOPE), undefined);
  });

  for (const failure of ['cancelled', 'rejected'] as const) {
    it(`keeps nothing longer for a HiveAuth request ${failure} before the wallet app signed`, () => {
      const { clock, page } = browser();
      const values = page();
      values.take(SCOPE, counter());
      clock.now = NOW + 30 * MINUTE;
      values.failed(SCOPE, new HiveAuthError(failure));
      clock.now = NOW + 66 * MINUTE;
      assert.equal(page().peek(SCOPE), undefined);
    });
  }

  it("forgets every kind of value kept for a signed-out account's operations, and only those", () => {
    const { items, store, clock, page } = browser();
    const draw = counter();
    page().take(SCOPE, draw);
    page().take('bob/withdrawHive', draw);
    page('order-terms').take('alice/buy', draw);
    forgetRetryValuesOf('alice', { store, now: () => clock.now });
    assert.equal(page().peek(SCOPE), undefined);
    assert.equal(page().peek('bob/withdrawHive'), 2);
    assert.equal(items.has('retry-values-order-terms'), false);
    assert.deepEqual([...items.keys()], ['retry-values-request-ids']);
  });
});
