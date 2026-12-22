import type { User } from '@smart-signer/types/common';
import type { LoginAuthority } from '@smart-signer/lib/auth/login-authority';
import { useLoginAuthority, type StoredKeyTypesOptions } from '@smart-signer/lib/auth/use-login-authority';
import { useSafeStorageLockState } from '@smart-signer/lib/auth/use-safe-storage-lock';
import { useTranslation } from '@/wallet/i18n/client';

export interface LoginAuthorityLabels {
  authority: LoginAuthority;
  /** True while the session's stored keys are being read: `authority` and the labels count only its own key */
  isPending: boolean;
  /** The keys the session holds, or the signer's name */
  chip: string;
  /** The account menu button's accessible name; names no key while the session's stored keys are unknown */
  accountMenu: string;
}

/** The header's words for what the session of `user` signs with; `options` as for `useStoredKeyTypes`. */
export function useLoginAuthorityLabels(user: User, options?: StoredKeyTypesOptions): LoginAuthorityLabels {
  const { t } = useTranslation('common_wallet');
  const { username } = user;
  const { authority, isPending, isKnown } = useLoginAuthority(user, options);
  const locked = useSafeStorageLockState(user) === 'locked';
  if (authority.kind === 'key') {
    // One key's name, or `posting_and_active`
    const keys = authority.keyTypes.join('_and_');
    const accountMenuKey = locked ? 'account_menu_key_locked' : 'account_menu_key';
    return {
      authority,
      isPending,
      chip: t(`navigation.user_menu.key_type.${keys}`),
      // The session's own key alone would understate a session holding another key too
      accountMenu: isKnown
        ? t(`navigation.user_menu.${accountMenuKey}.${keys}`, { username })
        : t('navigation.user_menu.account_menu', { username })
    };
  }
  const method = t(`navigation.user_menu.login_method.${authority.loginType}`);
  return {
    authority,
    isPending,
    chip: method,
    accountMenu: t('navigation.user_menu.account_menu_signer', { username, method })
  };
}
