import { useMutation, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEY } from '@smart-signer/lib/query-keys';
import { User } from '@smart-signer/types/common';
import * as userLocalStorage from '@smart-signer/lib/auth/user-localstore';
import { findAccount } from '@smart-signer/lib/auth/accounts';
import { setActiveUser } from '@smart-signer/lib/auth/active-user';
import { postAccountsChanged } from '@smart-signer/lib/auth/account-sync';
import { forgetAccount } from '@smart-signer/lib/auth/forget-account';
import { isSessionMissingAccount, switchAccountBackend } from '@smart-signer/lib/auth/session-requests';
import { requestInSameSession } from '@smart-signer/lib/auth/late-session';
import { sameSessionCheck } from '@smart-signer/lib/signer/same-session-check';
import { SignedOutError } from '@transaction/lib/signed-out';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('app');

/**
 * Every switch goes through the server, so its session follows the active account: it acts as an
 * account it holds, and as no one for an account signed in on the client only. Rejects with
 * `SignedOutError` when the user stored as it started signed out or was switched away from meanwhile.
 */
async function switchAccount(username: string): Promise<User> {
  const account = findAccount(userLocalStorage.getAccounts(), username);
  if (!account) {
    throw new Error(`Account ${username} is not signed in`);
  }
  const { authenticateOnBackend } = account;
  const serverUser = await requestInSameSession(sameSessionCheck(userLocalStorage.getUser().username), () =>
    switchAccountBackend({ username, authenticateOnBackend })
  );
  return authenticateOnBackend ? serverUser : account;
}

interface SwitchAccountCallbacks {
  /** Called with the new current user once the switch succeeded */
  onSuccess?: (user: User) => void;
  onError?: (username: string) => void;
}

/** Make an account signed in earlier in this session the current user. */
export function useSwitchAccount({ onSuccess, onError }: SwitchAccountCallbacks = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [QUERY_KEY.accounts],
    // Offline too: a paused mutation would keep the account menu's items disabled until back online
    networkMode: 'always',
    mutationFn: (params: { username: string }) => switchAccount(params.username),
    onSuccess: (user) => {
      setActiveUser(queryClient, user);
      postAccountsChanged();
      onSuccess?.(user);
    },
    // Here rather than in `mutate`'s callbacks: those do not run once the caller unmounted
    onError: (error, { username }) => {
      if (error instanceof SignedOutError) {
        logger.info('Dropped the switch to account %s: the user signed out or switched meanwhile', username);
        return;
      }
      logger.error(error, 'Switching to account %s failed', username);
      // The server session no longer holds this account (e.g. it expired): stop offering it, and
      // end its signer session in every app, as no tab can switch to it any more
      const account = isSessionMissingAccount(error) && findAccount(userLocalStorage.getAccounts(), username);
      if (account) forgetAccount(queryClient, account);
      onError?.(username);
    }
  });
}
