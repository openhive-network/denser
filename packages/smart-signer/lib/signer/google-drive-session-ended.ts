import type { KeyType } from '@smart-signer/types/common';
import { findInCauses } from '@smart-signer/lib/wrong-safe-storage-password';

// Kept apart from the Google Drive signer: the error toast, in every page's first chunks, imports this.

/**
 * The server session of a Google Drive sign-in has ended, so the app's Google Drive routes give no
 * token, and the signer could not sign in again for `username`: nothing was signed. The user signs
 * in again with `keyType`, the key the browser is signed in with.
 */
export class GoogleDriveSessionEndedError extends Error {
  readonly username: string;
  readonly keyType: KeyType;

  constructor(username: string, keyType: KeyType, options?: ErrorOptions) {
    super(`The signed-in session of ${username} has ended and the Google Drive sign-in was not made again`, options);
    this.name = 'GoogleDriveSessionEndedError';
    this.username = username;
    this.keyType = keyType;
  }
}

/** The GoogleDriveSessionEndedError `error` is or was caused by, if any */
export function findGoogleDriveSessionEnded(error: unknown): GoogleDriveSessionEndedError | undefined {
  const found = findInCauses(error, (candidate) => candidate instanceof GoogleDriveSessionEndedError);
  return found instanceof GoogleDriveSessionEndedError ? found : undefined;
}
