import { useRef } from 'react';
import { transactionService } from '@transaction/lib/lazy-transaction-service';
import { useOperationMutation } from '@ui/components/hooks/use-operation-mutation';
import { hbauthService } from '@smart-signer/lib/hbauth-service';
import { KeyAuthorityType } from '@smart-signer/lib/utils';
import { replaceRememberedKeys } from '@smart-signer/lib/signer/replaced-keys';
import { notifySafeStorageKeysChanged } from '@smart-signer/lib/signer/safe-storage-keys';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import type { User } from '@smart-signer/types/common';
import type { PasswordChange } from '@/wallet/lib/change-password-keys';
import { needsWalletUpdate, keyChangeFollowUp, loginMethodOf } from '@/wallet/lib/account-keys';
import { useTranslation } from '@/wallet/i18n/client';
import { useLocale } from '@ui/components/locale-context';
import { formatList, joinSentences } from '@ui/lib/locale-format';
import { getLogger } from '@ui/lib/logging';
import { POSTING_ACCOUNTS_QUERY_KEY } from './use-posting-accounts';
import { keyChangeFollowUpText } from '../key-change-follow-up';

const logger = getLogger('app');

/** How long the news that the password is changed waits for safe storage, which has no overall limit of its own */
const STORE_KEYS_TIMEOUT_MS = 10_000;

/** Asks for the safe storage password, or passkey, of `user`'s session unless its keys are unlocked */
async function unlockSafeStorage({ username, loginType, keyType }: User): Promise<void> {
  // The signer and its dialogs load only when the keys are changed
  const { SignerHbauth } = await import('@smart-signer/lib/signer/signer-hbauth');
  await new SignerHbauth({ username, loginType, keyType, storageType: 'localStorage' }).unlockStorage();
}

/**
 * Re-imports the new keys of every key type the account keeps in safe storage.
 *
 * @throws before it touches a key when safe storage is locked, as it then takes no new one
 */
function replaceStoredKeys({ account, wifs }: PasswordChange) {
  return hbauthService.withOnlineClient(async (client) => {
    const stored = await client.getRegisteredUserByUsername(account);
    const registered: readonly string[] = stored?.registeredKeyTypes ?? [];
    for (const [keyType, wif] of Object.entries(wifs)) {
      if (!wif || !registered.includes(keyType)) continue;
      if (!stored?.unlocked) throw new Error('Safe storage is locked');
      await client.invalidateExistingKey(account, keyType as KeyAuthorityType);
      await client.importKey(account, wif, keyType as KeyAuthorityType);
    }
  });
}

const storeKeysTimeout = () =>
  new Promise<never>((_resolve, reject) => {
    setTimeout(() => reject(new Error('Safe storage took too long')), STORE_KEYS_TIMEOUT_MS);
  });

interface ChangePasswordParams extends PasswordChange {
  /** The accounts (apps) allowed to post for the account, which the change drops */
  droppedPostingAccounts: readonly string[];
}

/** Makes change master password transaction, signed with the owner key given, in every kind of session. */
export const useChangePasswordMutation = () => {
  const { t } = useTranslation('common_wallet');
  const { locale } = useLocale();
  const { user } = useUserClient();
  const { loginType } = user;
  const isSafeStorageSession = loginMethodOf(loginType) === 'safe_storage';
  // Held here while the change runs only: the query client keeps a mutation's variables for minutes after it
  const ownerWif = useRef('');
  const { mutateAsync } = useOperationMutation({
    name: 'useChangePasswordMutation',
    run: async (params: ChangePasswordParams) => {
      // Before anything is signed, which a closed prompt or a wrong password then prevents
      if (isSafeStorageSession) await unlockSafeStorage(user);
      const broadcastResult = await transactionService.changeMasterPassword(
        params.account,
        params.keys,
        params.memoKey,
        ownerWif.current,
        { observe: true }
      );
      // The password is changed now: what fails from here on must not be told as a failed change
      replaceRememberedKeys(params.account, params.wifs);
      const areKeysStored = await Promise.race([replaceStoredKeys(params), storeKeysTimeout()]).then(
        () => true,
        (error: unknown) => {
          logger.warn(error, 'Password changed, but safe storage did not take the new keys of %s', params.account);
          return false;
        }
      );
      notifySafeStorageKeysChanged();
      return { account: params.account, broadcastResult, areKeysStored };
    },
    successToast: ({ areKeysStored }, { droppedPostingAccounts }) => {
      const followUp = needsWalletUpdate(keyChangeFollowUp(loginType));
      const dropped = droppedPostingAccounts.length > 0;
      const sentences = [
        followUp ? keyChangeFollowUpText(t, loginType) : t('change_password_page.success.description'),
        ...(areKeysStored ? [] : [t('account_keys.follow_up.safe_storage_not_replaced')]),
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
        duration: followUp || !areKeysStored || dropped ? 20_000 : undefined
      };
    },
    invalidate: (params) => [
      ['authority', params.account],
      ['signingKeys'],
      [POSTING_ACCOUNTS_QUERY_KEY, params.account]
    ],
    reportErrors: false
  });

  const changePassword = async (params: ChangePasswordParams, ownerKey: string): Promise<void> => {
    ownerWif.current = ownerKey;
    try {
      await mutateAsync(params);
    } finally {
      ownerWif.current = '';
    }
  };
  return { changePassword };
};
