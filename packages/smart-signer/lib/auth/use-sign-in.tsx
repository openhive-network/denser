import { useMutation, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEY } from '@smart-signer/lib/query-keys';
import { fetchJson } from '@smart-signer/lib/fetch-json';
import { PostLoginSchema } from '@smart-signer/lib/auth/utils';
import { User } from '@smart-signer/types/common';
import { csrfHeaderName } from '@smart-signer/lib/csrf-protection';
import { verifyLogin } from '@smart-signer/lib/verify-login';
import { getLogger } from '@ui/lib/logging';
import { appApiPath } from '@ui/lib/app-api-path';
import * as userLocalStorage from '@smart-signer/lib/auth/user-localstore';
import { addAccount, droppedAccounts } from '@smart-signer/lib/auth/accounts';
import { setAccounts, setActiveUser } from '@smart-signer/lib/auth/active-user';
import { postAccountsChanged } from '@smart-signer/lib/auth/account-sync';
import { destroyAccountSigner } from '@smart-signer/lib/auth/destroy-signer';
import { switchAccountBackend } from '@smart-signer/lib/auth/session-requests';
import { requestInSameSession } from '@smart-signer/lib/auth/late-session';
import type { SessionCheck } from '@smart-signer/lib/signer/same-session-check';

const logger = getLogger('app');

/**
 * Authenticate user via request to backend.
 *
 * @param {PostLoginSchema} data
 * @returns {Promise<User>}
 */
async function signInBackend(data: PostLoginSchema): Promise<User> {
  const url = appApiPath('/api/auth/login');
  return await fetchJson(url, {
    method: 'POST',
    headers: [
      ['content-type', 'application/json'],
      [csrfHeaderName, '1']
    ],
    body: JSON.stringify(data)
  });
}

async function signIn(data: PostLoginSchema, requireSession: SessionCheck): Promise<User> {
  const { authenticateOnBackend } = data;
  if (authenticateOnBackend) {
    return signInBackend(data);
  }
  const user = await verifyLogin(data);
  requireSession();
  // The session cannot hold this account: it must stop acting as one signed in before it
  await switchAccountBackend({ username: user.username, authenticateOnBackend: false });
  return user;
}

export interface SignInParams {
  data: PostLoginSchema;
  /**
   * For a sign-in the app starts by itself: once it throws, nothing is stored and the server session
   * the sign-in opened is taken back. A sign-in started by hand gives none, as no user need be stored.
   */
  requireSession?: SessionCheck;
}

export function useSignIn() {
  const queryClient = useQueryClient();
  const signInMutation = useMutation({
    mutationFn: async ({ data, requireSession = () => {} }: SignInParams) => {
      const user = await requestInSameSession(requireSession, () => signIn(data, requireSession));
      return ({ user });
    },
    onSuccess: (data) => {
      const { user } = data;
      const previousUser = queryClient.getQueryData<User>([QUERY_KEY.user]);
      const previousAccounts = userLocalStorage.getAccounts();
      const accounts = addAccount(previousAccounts, previousUser, user);
      setAccounts(queryClient, accounts);
      setActiveUser(queryClient, user);
      const dropped = droppedAccounts(previousAccounts, previousUser, accounts);
      // Named one by one, so the other tabs' and apps' signers end each dropped account's session too
      for (const account of dropped) {
        void destroyAccountSigner(account);
        postAccountsChanged({ removedUsername: account.username });
      }
      if (dropped.length === 0) postAccountsChanged();
    },
    onError: (error) => {
      throw error;
    }
  });
  return signInMutation;
}
