/* A safe-storage session's lock state for the "This device" section: whether its keys are locked, how long they stay unlocked while idle and whether active-key operations ask */
import { FC } from 'react';
import { Icons } from '@ui/components/icons';
import { Skeleton } from '@ui/components/skeleton';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useSafeStorageLockState } from '@smart-signer/lib/auth/use-safe-storage-lock';
import { useShownActiveCheck } from '@smart-signer/lib/auth/use-active-check-setting';
import SessionTimeNote from '@smart-signer/components/session-time-note';
import { LoginType, type User } from '@smart-signer/types/common';

const SafeStorageSessionNote: FC<{ user: User }> = ({ user }) => {
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const lockState = useSafeStorageLockState(user);
  const isSafeStorage = user.loginType === LoginType.hbauth;
  const activeCheck = useShownActiveCheck(isSafeStorage ? user.username : undefined);

  if (!isSafeStorage) return null;
  // Until the worker answers, the keys may be locked: the idle time alone would tell them unlocked
  if (lockState === 'unknown' || !ready) {
    return <Skeleton className="h-4 w-48" aria-busy="true" data-testid="safe-storage-session-note-pending" />;
  }
  return (
    <div className="flex flex-col gap-1">
      {lockState === 'locked' ? (
        <span className="flex items-center gap-1 font-semibold" data-testid="safe-storage-locked-note">
          <Icons.lock className="h-4 w-4 shrink-0" aria-hidden />
          {t('session_time.locked_note')}
        </span>
      ) : null}
      <SessionTimeNote className="text-muted-foreground" activeCheck={activeCheck} />
    </div>
  );
};

export default SafeStorageSessionNote;
