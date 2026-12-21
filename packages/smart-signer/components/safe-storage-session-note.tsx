/* The account menu's note on a safe-storage session: locked, or how long it stays unlocked while idle and whether active-key operations ask */
import { FC } from 'react';
import { cn } from '@ui/lib/utils';
import { Icons } from '@ui/components/icons';
import { Skeleton } from '@ui/components/skeleton';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useSafeStorageLockState } from '@smart-signer/lib/auth/use-safe-storage-lock';
import { useShownActiveCheck } from '@smart-signer/lib/auth/use-active-check-setting';
import SessionTimeNote from '@smart-signer/components/session-time-note';
import { LoginType, type User } from '@smart-signer/types/common';

const SafeStorageSessionNote: FC<{ user: User; className?: string }> = ({ user, className }) => {
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const lockState = useSafeStorageLockState(user);
  const isSafeStorage = user.loginType === LoginType.hbauth;
  const activeCheck = useShownActiveCheck(isSafeStorage ? user.username : undefined);

  if (!isSafeStorage) return null;
  // Until the worker answers, the keys may be locked: telling the idle time would tell them unlocked
  if (lockState === 'unknown' || !ready) {
    return <Skeleton className="h-3 w-32" aria-busy="true" data-testid="safe-storage-session-note-pending" />;
  }
  if (lockState === 'unlocked') return <SessionTimeNote className={className} activeCheck={activeCheck} />;
  return (
    <span className={cn('flex items-center gap-1', className)} data-testid="safe-storage-locked-note">
      <Icons.lock className="h-3 w-3 shrink-0" aria-hidden />
      {t('session_time.locked_note')}
    </span>
  );
};

export default SafeStorageSessionNote;
