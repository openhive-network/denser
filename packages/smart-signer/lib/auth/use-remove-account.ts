import { useMutation, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEY } from '@smart-signer/lib/query-keys';
import { fetchJson } from '@smart-signer/lib/fetch-json';
import { csrfHeaderName } from '@smart-signer/lib/csrf-protection';
import { User } from '@smart-signer/types/common';
import { PostAccountSchema } from '@smart-signer/lib/auth/utils';
import { forgetAccount } from '@smart-signer/lib/auth/forget-account';
import { getLogger } from '@ui/lib/logging';
import { appApiPath } from '@ui/lib/app-api-path';

const logger = getLogger('app');

async function removeAccountBackend(data: PostAccountSchema): Promise<User[]> {
  return await fetchJson(appApiPath('/api/auth/remove-account'), {
    method: 'POST',
    headers: [
      ['content-type', 'application/json'],
      [csrfHeaderName, '1']
    ],
    body: JSON.stringify(data)
  });
}

/**
 * Forget an account other than the current user, signing it out of its signer. Keys saved in plaintext for
 * it are to be settled with the user before (`useLeaveSavedKeys`).
 */
export function useRemoveAccount({ onError }: { onError?: (account: User) => void } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [QUERY_KEY.accounts],
    // Offline too: a paused mutation would keep the account menu's items disabled until back online
    networkMode: 'always',
    mutationFn: async (params: { account: User }) => {
      const { account } = params;
      if (account.authenticateOnBackend) {
        await removeAccountBackend({ username: account.username });
      }
    },
    onSuccess: (_data, { account }) => forgetAccount(queryClient, account),
    // Here rather than in `mutate`'s callbacks: those do not run once the caller unmounted
    onError: (error, { account }) => {
      logger.error(error, 'Removing account %s failed', account.username);
      onError?.(account);
    }
  });
}
