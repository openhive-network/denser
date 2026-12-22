/* The account menu's mark of a safe-storage session whose keys are locked: an icon no taller than the text beside it, so it moves nothing when it appears */
import { FC } from 'react';
import { Icons } from '@ui/components/icons';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useSafeStorageLockState } from '@smart-signer/lib/auth/use-safe-storage-lock';
import type { User } from '@smart-signer/types/common';

/** Nothing until the worker tells the keys locked, and nothing while they are unlocked */
const SafeStorageLockMark: FC<{ user: User }> = ({ user }) => {
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const locked = useSafeStorageLockState(user) === 'locked';
  if (!locked || !ready) return null;
  return (
    <Icons.lock
      role="img"
      aria-label={t('session_time.locked')}
      className="h-3.5 w-3.5 shrink-0"
      data-testid="safe-storage-lock-mark"
    />
  );
};

export default SafeStorageLockMark;
