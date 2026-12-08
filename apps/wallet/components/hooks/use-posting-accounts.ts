import { useQuery } from '@tanstack/react-query';
import { getAccount } from '@transaction/lib/hive-api';
import { postingAccountsOf } from '@/wallet/lib/change-password-keys';

export const POSTING_ACCOUNTS_QUERY_KEY = 'postingAccounts';

/** The accounts (apps) allowed to post for `username`, as the API node reports them */
export function usePostingAccounts(username: string) {
  return useQuery({
    queryKey: [POSTING_ACCOUNTS_QUERY_KEY, username],
    queryFn: async () => postingAccountsOf(await getAccount(username)),
    enabled: Boolean(username)
  });
}
