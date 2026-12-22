'use client';

import env from '@beam-australia/react-env';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { formatDateTime } from '@ui/lib/locale-format';
import { accountRecoveryUrl } from '@ui/lib/account-recovery-url';
import { cn } from '@ui/lib/utils';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import type { OwnerChange, OwnerChangeNotice } from '@smart-signer/lib/owner-change';

/**
 * Shown under a credential field that refused what was typed, when the account's owner key was
 * changed within the recovery period: when, until when the account can be recovered and by whom,
 * with a link to the deployment's recovery tool (`REACT_APP_ACCOUNT_RECOVERY_URL`) when it has one.
 */
export function OwnerChangeNoticeView({ notice, className }: { notice: OwnerChangeNotice; className?: string }) {
  // Also under the WIF key prompt of transaction signing, which must not suspend for the namespace
  const { t, ready, i18n } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  if (!ready) return null;
  const recoveryUrl = accountRecoveryUrl(env('ACCOUNT_RECOVERY_URL'));
  const values = (change: OwnerChange) => ({
    account: notice.account,
    recovery_account: notice.recoveryAccount,
    time: formatDateTime(change.replacedAt, i18n.language, 'mediumDateTime'),
    deadline: formatDateTime(change.recoverableUntil, i18n.language, 'mediumDateTime')
  });
  const [messageKey, changes]: [string, OwnerChange[]] =
    notice.kind === 'replaced-key'
      ? ['owner_change.replaced_owner_key', [notice.change]]
      : ['owner_change.owner_key_changed', notice.changes];
  return (
    <div
      role="status"
      className={cn('space-y-1 text-sm text-yellow-800 dark:text-yellow-200', className)}
      data-testid="owner-change-notice"
    >
      {changes.map((change) => (
        <p key={change.replacedAt.getTime()}>{t(messageKey, values(change))}</p>
      ))}
      {recoveryUrl && (
        <a
          className="font-semibold underline"
          href={recoveryUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="owner-change-recovery-link"
        >
          {t('owner_change.recover_account')}
        </a>
      )}
    </div>
  );
}
