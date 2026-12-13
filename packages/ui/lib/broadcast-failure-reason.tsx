import type { ReactNode } from 'react';
import { findMissingAuthority } from '@hive/transaction/lib/missing-authority';
import { findNotEnoughRc } from '@hive/transaction/lib/not-enough-rc';
import { findTransactionExpirationRejection } from '@hive/transaction/lib/transaction-expired';
import { type InsufficientBalance, transformError } from '@hive/transaction/lib/transform-error';
import { ErrorToastTitle } from '@smart-signer/components/error-toast-title';
import { MissingAuthorityMessage } from '@smart-signer/components/missing-authority-message';
import { NotEnoughRcMessage } from '@smart-signer/components/not-enough-rc-message';
import ErrorToastContent from '@ui/components/error-toast-content';

// The texts of these reasons elsewhere say nothing was sent, which a node's error answer does not show
const INSUFFICIENT_BALANCE_REASON_KEYS: Record<InsufficientBalance, string> = {
  rewards_already_claimed: 'broadcast_error.node_refused_rewards_already_claimed',
  balance_too_low: 'broadcast_error.node_refused_balance_too_low'
};
const EXPIRATION_REASON_KEY = 'broadcast_error.node_refused_expiration';

/**
 * The reason a node gave in its error answer to a broadcast, as the user is told it: the missing key or
 * the RC short as their own messages, any other as the error toast titles it, with the node's answer to
 * expand when it is no well-known one (`isWellKnownError`, not worth reporting).
 */
export function broadcastFailureReason<T>(
  cause: unknown,
  ctx?: { method: string; params: T }
): { reason: ReactNode; isWellKnownError: boolean } {
  const missingAuthority = findMissingAuthority(cause);
  if (missingAuthority) return { reason: <MissingAuthorityMessage role={missingAuthority} />, isWellKnownError: true };
  const notEnoughRc = findNotEnoughRc(cause);
  if (notEnoughRc) return { reason: <NotEnoughRcMessage {...notEnoughRc} />, isWellKnownError: true };
  if (findTransactionExpirationRejection(cause)) {
    return { reason: <ErrorToastTitle titleKey={EXPIRATION_REASON_KEY} />, isWellKnownError: true };
  }
  const { fullError, insufficientBalance, errorTitleKey, errorTitle, isWellKnownError } = transformError(cause, ctx);
  const titleKey = insufficientBalance ? INSUFFICIENT_BALANCE_REASON_KEYS[insufficientBalance] : errorTitleKey;
  return {
    reason: (
      <ErrorToastContent
        errorTitle={titleKey ? <ErrorToastTitle titleKey={titleKey} /> : errorTitle}
        fullError={fullError}
        displayControls={!isWellKnownError}
      />
    ),
    isWellKnownError
  };
}
