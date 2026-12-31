import type { OnlineClient, OfflineClient } from '@hiveio/hb-auth';

import {
  getOnlineClient,
  getOfflineClient,
  getLiteWalletClient,
  logoutFromEveryWorker,
  logoutEveryoneFromStartedWorkers,
  logoutFromStartedWorkers,
  withOnlineClient,
  type LiteWalletClient,
  type OnlineClientOperationOptions
} from "@hive/common-hiveio-packages";
import { forgetSafeStorageLock } from '@hive/common-hiveio-packages/safe-storage-lock';
import { getLogger } from '@ui/lib/logging';
import { subscribeLogout } from '@smart-signer/lib/auth/logout-notice';
import { subscribeAccountsChanged } from '@smart-signer/lib/auth/account-sync';
import { savedLoginName } from '@smart-signer/lib/saved-login-name';

const logger = getLogger('app');

/** Asks for the safe storage password of `username` in the dialog signing asks for it in */
async function requestSafeStoragePassword(username: string): Promise<string> {
  // The dialog loads only for the operations that need it
  const [{ PasswordDialogModalPromise }, { PasswordFormMode }] = await Promise.all([
    import('@smart-signer/components/password-dialog'),
    import('@smart-signer/components/password-form')
  ]);
  const { password }: { password: string } = await PasswordDialogModalPromise({
    isOpen: true,
    passwordFormOptions: {
      mode: PasswordFormMode.HBAUTH,
      savedAs: savedLoginName(username, 'safeStorage'),
      showSessionTime: true,
      i18nKeysForCaptions: {
        description: 'password_form.safe_storage_recovery_description',
        inputPasswordPlaceholder: 'login_form.password_hbauth_placeholder'
      },
      i18nValues: { username }
    }
  });
  return password;
}

const OPERATION_OPTIONS: OnlineClientOperationOptions = { requestPassword: requestSafeStoragePassword };

class HbauthService {
  async getOnlineClient(): Promise<OnlineClient> {
    return await getOnlineClient();
  }
  async getOfflineClient(): Promise<OfflineClient> {
    return await getOfflineClient();
  }
  /** The offline client of the lite accounts' entries, named `did:lite:…` */
  async getLiteWalletClient(): Promise<LiteWalletClient> {
    return await getLiteWalletClient();
  }
  /** Runs `operation` with the online client; a key write it repeats in another worker asks for the password when needed */
  withOnlineClient<T>(operation: (client: OnlineClient) => Promise<T>): Promise<T> {
    return withOnlineClient(operation, OPERATION_OPTIONS);
  }
  async logout(username: string): Promise<void> {
    await logoutFromEveryWorker(username);
  }
}

export const hbauthService = new HbauthService();

// Another tab's logout locked the workers of its own app; the workers of this app, which may be
// another one, still hold the keys unlocked for every page of it. Every account is locked, also those
// this page never knew were signed in, as the logout ended the session of each. Likewise on this
// tab's logout, for the accounts its stored list misses.
subscribeLogout(() => {
  // The keys the logout locks did not lock idle: the lock state is asked anew
  forgetSafeStorageLock();
  logoutEveryoneFromStartedWorkers().catch((error: unknown) => {
    logger.error(error, 'Failed to lock the safe storage keys after a logout');
  });
});

// Likewise for an account another tab removed: its signer ended the account's session in its own app
// only. Not on the server, which renders this module's importers and has no tabs.
if (typeof window !== 'undefined') {
  subscribeAccountsChanged(({ removedUsername }) => {
    if (!removedUsername) return;
    logoutFromStartedWorkers(removedUsername).catch((error: unknown) => {
      logger.error(error, 'Failed to lock the safe storage keys of %s after another tab removed it', removedUsername);
    });
  });
}
