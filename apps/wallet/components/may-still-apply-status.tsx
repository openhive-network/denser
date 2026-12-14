'use client';

import { useMemo } from 'react';
import { BroadcastFailedError } from '@transaction/lib/broadcast-failure';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { formatDateTime } from '@ui/lib/locale-format';
import { broadcastFailureReasonTitle } from '@ui/lib/broadcast-failure-reason';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { EARLIER_BROADCAST_MESSAGE_KEYS } from '@smart-signer/components/earlier-broadcast-pending-message';
import type { MayStillApplyFailure } from '@/wallet/lib/may-still-apply-failure';

function MayStillApplyText({ failure }: { failure: MayStillApplyFailure }) {
  const { t, ready, i18n } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  // Telling the reason runs the failure through transformError, which logs it: once per failure
  const reason = useMemo(
    () => (failure instanceof BroadcastFailedError ? broadcastFailureReasonTitle(failure.cause) : null),
    [failure]
  );
  if (!ready) return null;
  const time = failure.expiration ? formatDateTime(failure.expiration, i18n.language, 'time') : null;
  if (!(failure instanceof BroadcastFailedError)) {
    return <p>{t(EARLIER_BROADCAST_MESSAGE_KEYS[failure.state], { time })}</p>;
  }
  return (
    <>
      <p>{reason}</p>
      <p>{t('request_error.broadcast_failed', { ns: 'smart-signer' })}</p>
      {time ? <p>{t('request_error.pending_until', { ns: 'smart-signer', time })}</p> : null}
    </>
  );
}

/**
 * Tells screen readers what the toast of `failure` does, which the modal dialog this sits in hides from
 * them: the node's reason, when it answered with an error, that the transaction may still apply (until
 * when) and what sending it again does. Mounted with the dialog, empty without a failure, so that the
 * text put in it is announced. Visually hidden: the toast shows it on screen, and this takes no room in
 * the dialog, whose buttons would otherwise move under the toast.
 */
export function MayStillApplyStatus({ failure }: { failure: MayStillApplyFailure | null }) {
  return (
    <div role="status" aria-live="polite" className="sr-only" data-testid="transfer-dialog-may-still-apply">
      {failure ? <MayStillApplyText failure={failure} /> : null}
    </div>
  );
}
