import type { ReactNode } from 'react';
import { findMissingAuthority } from '@hive/transaction/lib/missing-authority';
import { findNotEnoughRc } from '@hive/transaction/lib/not-enough-rc';
import { findTransactionExpirationRejection } from '@hive/transaction/lib/transaction-expired';
import {
  GENERIC_ERROR_TITLE_KEY,
  type InsufficientBalance,
  transformError
} from '@hive/transaction/lib/transform-error';
import { ErrorToastTitle } from '@smart-signer/components/error-toast-title';
import {
  MISSING_AUTHORITY_MESSAGE_KEYS,
  MissingAuthorityMessage
} from '@smart-signer/components/missing-authority-message';
import { NotEnoughRcMessage } from '@smart-signer/components/not-enough-rc-message';
import ErrorToastContent from '@ui/components/error-toast-content';

// The texts of these reasons elsewhere say nothing was sent, which a node's error answer does not show
const INSUFFICIENT_BALANCE_REASON_KEYS: Record<InsufficientBalance, string> = {
  rewards_already_claimed: 'broadcast_error.node_refused_rewards_already_claimed',
  balance_too_low: 'broadcast_error.node_refused_balance_too_low'
};
const EXPIRATION_REASON_KEY = 'broadcast_error.node_refused_expiration';
const NOT_ENOUGH_RC_REASON_KEY = 'broadcast_error.not_enough_rc';
// The node's own message of an unknown reason is wax's English stack text: it stays behind the toast's expand control
const UNKNOWN_REASON_KEY = 'broadcast_error.node_refused_unknown';

function reasonKey(insufficientBalance: InsufficientBalance | null, errorTitleKey: string | undefined) {
  if (insufficientBalance) return INSUFFICIENT_BALANCE_REASON_KEYS[insufficientBalance];
  if (errorTitleKey === GENERIC_ERROR_TITLE_KEY) return UNKNOWN_REASON_KEY;
  return errorTitleKey;
}

/**
 * The reason a node gave in its error answer to a broadcast, as the user is told it: the missing key or
 * the RC short as their own messages, a well-known one (`isWellKnownError`, not worth reporting) as the error
 * toast titles it, an unknown one as a generic refusal with the node's answer to expand.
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
  const titleKey = reasonKey(insufficientBalance, errorTitleKey);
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

/**
 * The reason of `broadcastFailureReason` as one line in the surrounding text's colour, without the RC
 * amounts or the node's answer to expand: for the failure told again outside the toast.
 */
export function broadcastFailureReasonTitle(cause: unknown): ReactNode {
  const missingAuthority = findMissingAuthority(cause);
  if (missingAuthority) return <ErrorToastTitle titleKey={MISSING_AUTHORITY_MESSAGE_KEYS[missingAuthority]} />;
  if (findNotEnoughRc(cause)) return <ErrorToastTitle titleKey={NOT_ENOUGH_RC_REASON_KEY} />;
  if (findTransactionExpirationRejection(cause)) return <ErrorToastTitle titleKey={EXPIRATION_REASON_KEY} />;
  const { insufficientBalance, errorTitleKey, errorTitle } = transformError(cause);
  const titleKey = reasonKey(insufficientBalance, errorTitleKey);
  return titleKey ? <ErrorToastTitle titleKey={titleKey} /> : errorTitle;
}
