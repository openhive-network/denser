import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The package's path aliases; the error class is restated, as its module's parameter properties need a transform.
const EARLIER_BROADCAST_ERROR = `export class EarlierBroadcastPendingError extends Error {
  constructor(transactionId, state) { super('earlier'); this.transactionId = transactionId; this.state = state; }
}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@hive/transaction/lib/unconfirmed-broadcasts')
      return { url: `data:text/javascript,${encodeURIComponent(EARLIER_BROADCAST_ERROR)}`, shortCircuit: true };
    if (specifier === '@hive/transaction/lib/broadcast-settlement')
      return nextResolve(new URL('../../transaction/lib/broadcast-settlement.ts', import.meta.url).href, context);
    return nextResolve(specifier, context);
  }
});

const { RetryValues } = await import('./retry-values.ts');
const { EarlierBroadcastPendingError } = await import('@hive/transaction/lib/unconfirmed-broadcasts');
const { notifyBroadcastSettled } = await import('../../transaction/lib/broadcast-settlement.ts');

const SCOPE = 'alice/withdrawHive';

/** A failure after the transaction was sent, as `TransactionNotConfirmedError` reports it. */
class SentTransactionError extends Error {
  readonly transactionId: string;

  constructor(transactionId: string) {
    super(`Transaction ${transactionId} was broadcast but not seen in a block in time`);
    this.transactionId = transactionId;
  }
}

function counter() {
  let drawn = 0;
  return () => ++drawn;
}

describe('RetryValues', () => {
  it('keeps the drawn value per scope until it is released', () => {
    const values = new RetryValues<number>();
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
    const values = new RetryValues<string>();
    assert.equal(values.peek(SCOPE), undefined);
    values.keep(SCOPE, 'ciphertext');
    assert.equal(values.peek(SCOPE), 'ciphertext');
    assert.equal(
      values.take(SCOPE, () => 'other'),
      'ciphertext'
    );
  });

  it('releases the value when a retry finds the earlier transaction applied', () => {
    const values = new RetryValues<number>();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new EarlierBroadcastPendingError('aa', 'applied'));
    assert.equal(values.take(SCOPE, draw), 2);
  });

  it('keeps the value while the earlier transaction may still apply, or nothing was sent', () => {
    const values = new RetryValues<number>();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new EarlierBroadcastPendingError('aa', 'may_still_apply'));
    values.failed(SCOPE, new Error('The signer refused'));
    values.failed(SCOPE, new SentTransactionError('bb'));
    assert.equal(values.take(SCOPE, draw), 1);
  });

  for (const settlement of ['applied', 'expired'] as const) {
    it(`releases the value once the chain tells its transaction ${settlement}`, () => {
      const values = new RetryValues<number>();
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

  it('keeps the value when the chain cannot tell how its transaction settled', () => {
    const values = new RetryValues<number>();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentTransactionError('ee'));
    notifyBroadcastSettled({ transactionId: 'ee', settlement: 'unknown' });
    assert.equal(values.take(SCOPE, draw), 1);
  });

  it('follows the transaction of the last attempt sent', () => {
    const values = new RetryValues<number>();
    const draw = counter();
    values.take(SCOPE, draw);
    values.failed(SCOPE, new SentTransactionError('ff'));
    values.failed(SCOPE, new SentTransactionError('gg'));
    notifyBroadcastSettled({ transactionId: 'ff', settlement: 'expired' });
    assert.equal(values.take(SCOPE, draw), 1);
    notifyBroadcastSettled({ transactionId: 'gg', settlement: 'expired' });
    assert.equal(values.take(SCOPE, draw), 2);
  });
});
