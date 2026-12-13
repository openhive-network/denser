import { describe, it } from 'mocha';
import { expect } from 'chai';
import { BroadcastFailedError, toSentBroadcastError } from './broadcast-failure';
import { TransactionNotConfirmedError } from './transaction-inclusion';

describe('toSentBroadcastError', () => {
  const EXPIRATION = new Date('2026-12-13T22:18:03Z');

  it("carries a node's error answer as a broadcast that may still apply, with the node's reason", () => {
    const answer = Object.assign(new Error('Assert Exception: transaction_expiration_exception'), {
      name: 'WaxChainApiError'
    });
    const error = toSentBroadcastError(answer, 'a2192469', EXPIRATION);

    if (!(error instanceof BroadcastFailedError)) return expect.fail('not a BroadcastFailedError');
    expect(error).to.include({ transactionId: 'a2192469', expiration: EXPIRATION, cause: answer });
    expect(error.message).to.include('transaction_expiration_exception');
  });

  it('keeps a request that got no answer a not-confirmed error', () => {
    const timeout = Object.assign(new Error('Request timed out: "POST https://api.hive.blog"'), {
      name: 'WaxRequestTimeoutError'
    });
    expect(toSentBroadcastError(timeout, 'a2192469', EXPIRATION)).to.be.instanceOf(TransactionNotConfirmedError);
  });

  it("takes WorkerBee's own error as not confirmed when told how to tell it", () => {
    class WorkerBeeError extends Error {}
    const error = toSentBroadcastError(new WorkerBeeError('scanner'), 'a2192469', EXPIRATION, (e) => e instanceof WorkerBeeError);
    expect(error).to.be.instanceOf(TransactionNotConfirmedError);
  });
});
