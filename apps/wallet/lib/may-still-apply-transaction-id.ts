import { BroadcastFailedError } from '@transaction/lib/broadcast-failure';
import { EarlierBroadcastPendingError } from '@transaction/lib/unconfirmed-broadcasts';

/**
 * The id of the transaction a failure names as one that may still apply, or has applied, without closing
 * the dialog that submitted it (see `closesDialogOnFailure`); null for any other failure.
 */
export function mayStillApplyTransactionId(error: unknown): string | null {
  return error instanceof BroadcastFailedError || error instanceof EarlierBroadcastPendingError
    ? error.transactionId
    : null;
}
