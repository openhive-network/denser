import { transactionService } from '@transaction/lib/lazy-transaction-service';
import { useOperationMutation } from '@ui/components/hooks/use-operation-mutation';
import { hbauthService } from '@smart-signer/lib/hbauth-service';
import { KeyAuthorityType } from '@smart-signer/lib/utils';
import { getTabWif, rememberTabWif } from '@smart-signer/lib/signer/tab-credentials';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import type { PasswordChange } from '@/wallet/lib/change-password-keys';
import { needsWalletUpdate, keyChangeFollowUp } from '@/wallet/lib/account-keys';
import { useTranslation } from '@/wallet/i18n/client';
import { useLocale } from '@ui/components/locale-context';
import { formatList, joinSentences } from '@ui/lib/locale-format';
import { POSTING_ACCOUNTS_QUERY_KEY } from './use-posting-accounts';
import { keyChangeFollowUpText } from '../key-change-follow-up';

/** Re-imports the new keys of every key type the account keeps in safe storage. */
function replaceStoredKeys({ account, wifs }: PasswordChange) {
  return hbauthService.withOnlineClient(async (client) => {
    const registered: readonly string[] = (await client.getRegisteredUserByUsername(account))?.registeredKeyTypes ?? [];
    for (const [keyType, wif] of Object.entries(wifs)) {
      if (!wif || !registered.includes(keyType)) continue;
      await client.invalidateExistingKey(account, keyType as KeyAuthorityType);
      await client.importKey(account, wif, keyType as KeyAuthorityType);
    }
  });
}

/** Keeps the new key of each role this tab kept the replaced key of, so a WIF session goes on signing. */
function replaceTabKeys({ account, wifs }: PasswordChange) {
  for (const role of ['posting', 'active'] as const) {
    const wif = wifs[role];
    if (wif && getTabWif(account, role) !== null) rememberTabWif(account, [role], wif);
  }
}

interface ChangePasswordParams extends PasswordChange {
  /** The accounts (apps) allowed to post for the account, which the change drops */
  droppedPostingAccounts: readonly string[];
}

/** Makes change master password transaction. */
export const useChangePasswordMutation = () => {
  const { t } = useTranslation('common_wallet');
  const { locale } = useLocale();
  const { loginType } = useUserClient().user;
  return useOperationMutation({
    name: 'useChangePasswordMutation',
    run: async (params: ChangePasswordParams) => {
      const broadcastResult = await transactionService.changeMasterPassword(
        params.account,
        params.keys,
        params.memoKey,
        { observe: true, singleSignKeyType: 'owner' }
      );
      replaceTabKeys(params);
      await replaceStoredKeys(params);
      return { account: params.account, broadcastResult };
    },
    successToast: (_data, { droppedPostingAccounts }) => {
      const followUp = needsWalletUpdate(keyChangeFollowUp(loginType));
      const dropped = droppedPostingAccounts.length > 0;
      const sentences = [
        followUp ? keyChangeFollowUpText(t, loginType) : t('change_password_page.success.description'),
        ...(dropped
          ? [
              t('change_password_page.success.posting_accounts_dropped', {
                accounts: formatList(droppedPostingAccounts, locale)
              })
            ]
          : [])
      ];
      return {
        title: t('change_password_page.success.title'),
        description: joinSentences(sentences, locale),
        // Long enough to read what is left to do
        duration: followUp || dropped ? 20_000 : undefined
      };
    },
    invalidate: (params) => [
      ['authority', params.account],
      ['signingKeys'],
      [POSTING_ACCOUNTS_QUERY_KEY, params.account]
    ],
    reportErrors: false
  });
};
