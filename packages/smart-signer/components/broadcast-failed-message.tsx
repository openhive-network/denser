'use client';

import type { ReactNode } from 'react';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { TransactionNotConfirmedMessage } from '@smart-signer/components/transaction-not-confirmed-message';

/**
 * Tells the user the node answered their transaction with an error, `reason`, but may have taken it, so it
 * may still apply (until its `expiration`, when known), and that sending it again resends the same
 * transaction; names it, linked to `explorerDomain` when one is set.
 */
export function BroadcastFailedMessage({
  reason,
  transactionId,
  expiration,
  explorerDomain
}: {
  reason: ReactNode;
  transactionId: string;
  expiration?: Date;
  explorerDomain?: string;
}) {
  // The toast can be the first thing on the page to need this namespace: render once it has loaded
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  if (!ready) return null;
  return (
    <div data-testid="broadcast-failed-message">
      <div data-testid="broadcast-failed-reason">
        {reason}
      </div>
      <TransactionNotConfirmedMessage
        transactionId={transactionId}
        explorerDomain={explorerDomain}
        expiration={expiration}
        message={t('request_error.broadcast_failed')}
      />
    </div>
  );
}
