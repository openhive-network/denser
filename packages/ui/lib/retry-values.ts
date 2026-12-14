import { subscribeToBroadcastSettlement } from '@hive/transaction/lib/broadcast-settlement';
import { EarlierBroadcastPendingError } from '@hive/transaction/lib/unconfirmed-broadcasts';

interface KeptValue<T> {
  value: T;
  /** The transaction last sent with it that may still apply, once an attempt failed after sending it. */
  transactionId?: string;
}

/** The id of the transaction a failed attempt sent, or found sent earlier, when it names one. */
function sentTransactionId(error: unknown): string | undefined {
  if (error instanceof Error && 'transactionId' in error && typeof error.transactionId === 'string') {
    return error.transactionId;
  }
  return undefined;
}

/**
 * Values an operation's attempt draws (a request id, an order id and expiration, a memo's ciphertext), kept
 * per scope (the account and the operation) for the page's lifetime, so a retry repeats the same operation
 * however often the form that draws them is closed and remounted: a broadcast that may still apply is then
 * sent again as the same transaction, and cannot apply twice. A value is released once its attempt is
 * settled: on success (`release`), when a retry finds the earlier transaction applied (`failed`), and when
 * the chain tells that transaction applied or expired. The next attempt then draws anew.
 */
export class RetryValues<T> {
  private readonly kept = new Map<string, KeptValue<T>>();

  constructor() {
    subscribeToBroadcastSettlement(({ transactionId, settlement }) => {
      if (settlement === 'unknown') return;
      for (const [scope, kept] of this.kept) {
        if (kept.transactionId === transactionId) this.kept.delete(scope);
      }
    });
  }

  /** The value kept for `scope`, else one `draw` gives, kept until released. */
  take(scope: string, draw: () => T): T {
    const kept = this.kept.get(scope);
    if (kept) return kept.value;
    const value = draw();
    this.kept.set(scope, { value });
    return value;
  }

  /** The value kept for `scope`, if any. */
  peek(scope: string): T | undefined {
    return this.kept.get(scope)?.value;
  }

  /** Keeps `value` for `scope`, drawn outside `take` (asynchronously). */
  keep(scope: string, value: T): void {
    this.kept.set(scope, { value });
  }

  /** Drops the value kept for `scope`: its attempt succeeded. */
  release(scope: string): void {
    this.kept.delete(scope);
  }

  /**
   * Tells how `scope`'s attempt failed: an earlier transaction found applied releases the value; one sent
   * that may still apply keeps it until the chain tells how that transaction settled.
   */
  failed(scope: string, error: unknown): void {
    if (error instanceof EarlierBroadcastPendingError && error.state === 'applied') {
      this.release(scope);
      return;
    }
    const kept = this.kept.get(scope);
    const transactionId = sentTransactionId(error);
    if (kept && transactionId) kept.transactionId = transactionId;
  }
}
