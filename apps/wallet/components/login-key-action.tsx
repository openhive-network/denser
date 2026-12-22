import { useCallback } from 'react';
import { Button } from '@ui/components/button';
import { Icons } from '@ui/components/icons';
import { KeyType } from '@smart-signer/types/common';
import { missingKeyType, type LoginAuthority } from '@smart-signer/lib/auth/login-authority';
import { useTranslation } from '@/wallet/i18n/client';

interface LoginKeyActionProps {
  authority: LoginAuthority;
  /** Starts a login of the same account with `keyType` */
  onSwitchKey: (keyType: KeyType) => void;
}

const LABEL_KEYS = {
  [KeyType.active]: 'navigation.user_menu.log_in_with_active_key',
  [KeyType.posting]: 'navigation.user_menu.switch_to_posting_key'
} as const;

function toKeyType(keyType: ReturnType<typeof missingKeyType>): KeyType | null {
  if (keyType === KeyType.active) return KeyType.active;
  if (keyType === KeyType.posting) return KeyType.posting;
  return null;
}

/**
 * The "This device" action for the key a session lacks: moves the session to it (up to the active key,
 * or back down to the posting key). None when the session holds both keys, for a session that can add
 * the key to safe storage, which How you sign on the same page does, or for a signer, which picks the
 * key for each operation.
 */
const LoginKeyAction = ({ authority, onSwitchKey }: LoginKeyActionProps) => {
  const { t } = useTranslation('common_wallet');
  const targetKeyType = toKeyType(missingKeyType(authority));
  const canAddKey = authority.kind === 'key' && authority.canAddKey;
  const handleSelect = useCallback(() => {
    if (targetKeyType) onSwitchKey(targetKeyType);
  }, [targetKeyType, onSwitchKey]);
  if (!targetKeyType || canAddKey) return null;

  return (
    <Button variant="outline" size="sm" className="self-start" onClick={handleSelect} data-testid="login-key-action">
      <Icons.keyRound className="me-2 h-4 w-4" />
      {t(LABEL_KEYS[targetKeyType])}
    </Button>
  );
};

export default LoginKeyAction;
