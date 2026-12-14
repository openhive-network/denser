import { describeError } from './describe-error';
import { TransactionNotConfirmedError, toNotConfirmedError, toObservedBroadcastError } from './transaction-inclusion';

/**
 * A broadcast that failed once the transaction may have reached a node: the node, or a gateway in front
 * of it, answered the request with an error or an HTTP error status. The node may have taken the
 * transaction all the same, so it may still apply until its `expiration`. The message carries the
 * cause's, the node's reason.
 */
export class BroadcastFailedError extends Error {
  readonly transactionId: string;
  /** The transaction's expiration, when known: until then a block may still include it. */
  readonly expiration?: Date;

  constructor(transactionId: string, cause: unknown, expiration?: Date) {
    super(`Broadcast of transaction ${transactionId} failed: ${describeError(cause)}`, { cause });
    this.name = 'BroadcastFailedError';
    this.transactionId = transactionId;
    this.expiration = expiration;
  }
}

/**
 * The failure of a broadcast whose request may have gone out, as the error to report: a
 * `TransactionNotConfirmedError` when the request got no answer or the transaction was not seen in a
 * block in time (`toObservedBroadcastError`, or `toNotConfirmedError` without `isWorkerBeeError`), else a
 * `BroadcastFailedError` carrying it.
 */
export function toSentBroadcastError(
  error: unknown,
  transactionId: string,
  expiration?: Date,
  isWorkerBeeError?: (error: unknown) => boolean
): TransactionNotConfirmedError | BroadcastFailedError {
  const notConfirmed = isWorkerBeeError
    ? toObservedBroadcastError(error, transactionId, isWorkerBeeError, expiration)
    : toNotConfirmedError(error, transactionId, expiration);
  return notConfirmed instanceof TransactionNotConfirmedError
    ? notConfirmed
    : new BroadcastFailedError(transactionId, error, expiration);
}
