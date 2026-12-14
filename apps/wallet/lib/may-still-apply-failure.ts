import { BroadcastFailedError } from '@transaction/lib/broadcast-failure';
import { EarlierBroadcastPendingError } from '@transaction/lib/unconfirmed-broadcasts';

export type MayStillApplyFailure = BroadcastFailedError | EarlierBroadcastPendingError;

/**
 * The failure itself when it names a transaction that may still apply, or has applied, without closing
 * the dialog that submitted it (see `closesDialogOnFailure`); null for any other failure.
 */
export function mayStillApplyFailure(error: unknown): MayStillApplyFailure | null {
  return error instanceof BroadcastFailedError || error instanceof EarlierBroadcastPendingError ? error : null;
}
