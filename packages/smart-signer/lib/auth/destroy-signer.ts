import { User } from '@smart-signer/types/common';
import { isStorageAvailable } from '@smart-signer/lib/utils';
import {
  clearAccountTokens,
  clearAllCredentials,
  clearStoredDriveEncryptionKeys
} from '@smart-signer/lib/signer/credential-storage';
import { forgetAllTabCredentials, forgetTabCredentials } from '@smart-signer/lib/signer/tab-credentials';
import { forgetRememberedSafeStorageKeyTypes } from '@smart-signer/lib/auth/remembered-key-types';
import { subscribeLogout } from '@smart-signer/lib/auth/logout-notice';
import { subscribeAccountsChanged } from '@smart-signer/lib/auth/account-sync';
import { getLogger } from '@hive/ui/lib/logging';
import { forgetRetryValuesOf } from '@hive/ui/lib/retry-value-store';

const logger = getLogger('app');

/**
 * Delete the tokens stored for `user`, the keys this tab keeps for it, the key types recorded of its safe
 * storage and the values kept for its operations' retries, then end the signer session (unlocked keys,
 * tokens) it signed in with. Failures to end the session are logged. Its WIF keys saved in plaintext, maybe
 * the user's only copy, stay: they go as the user says, whom signing out and removing the account ask first
 * (`useLeaveSavedKeys`). A session that ends by itself asks nobody.
 */
export async function destroyAccountSigner(user: User): Promise<void> {
  const { username, loginType, keyType } = user;
  forgetTabCredentials(username);
  forgetRetryValuesOf(username);
  forgetRememberedSafeStorageKeyTypes(username);
  if (isStorageAvailable('localStorage')) {
    clearAccountTokens(window.localStorage, username);
  }
  try {
    const { getSigner } = await import('@smart-signer/lib/signer/get-signer');
    const signer = getSigner({ username, loginType, keyType, storageType: 'localStorage' });
    await signer.destroy();
  } catch (error) {
    logger.error(error, 'Failed to destroy signer of %s', username);
  }
}

/**
 * Delete the credentials stored for every account, including those of accounts no longer listed,
 * the keys this tab keeps for them and the key types recorded of their safe storage.
 */
export function clearStoredCredentials(): void {
  forgetAllTabCredentials();
  forgetRememberedSafeStorageKeyTypes();
  if (isStorageAvailable('localStorage')) {
    clearAllCredentials(window.localStorage);
  }
}

/**
 * Remove the Google Drive wallet encryption keys earlier versions stored, of every account: the
 * wallet is opened with its password for each read now, and no encryption key is kept.
 */
export function clearStoredDriveKeys(): void {
  if (isStorageAvailable('localStorage')) {
    clearStoredDriveEncryptionKeys(window.localStorage);
  }
}

// A logout or an account removal in another tab ends those sessions here too: the keys this tab
// keeps for them must not sign once they are signed out. Not on the server, which has no tabs.
if (typeof window !== 'undefined') {
  subscribeLogout(forgetAllTabCredentials);
  subscribeAccountsChanged(({ removedUsername }) => {
    if (removedUsername) forgetTabCredentials(removedUsername);
  });
}
