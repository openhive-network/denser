import { AuthFailureError } from '@smart-signer/lib/auth-failure';

/**
 * The user gave up Google's consent: closed its window, or ended the operation that was about to ask
 * for it. The message says "user cancelled" so that it is not reported as a failure. Unlike after a
 * `GoogleDriveSignInCancelledError`, trying the same operation again asks Google again, so a caller
 * may leave its form open for a retry.
 */
export class GoogleDriveConsentCancelledError extends Error {
  constructor(reason: string) {
    super(`User cancelled Google's consent: ${reason}`);
    this.name = 'GoogleDriveConsentCancelledError';
  }
}

/** The browser did not open Google's consent window; the error toast tells the user to allow it */
export class GoogleDrivePopupBlockedError extends AuthFailureError {
  constructor() {
    super("The browser blocked Google's sign-in window", 'google_drive_error.popup_blocked');
    this.name = 'GoogleDrivePopupBlockedError';
  }
}

/** The error of Google Identity Services' `error_callback`, by its `type` */
export function googleConsentWindowError(type: string): Error {
  if (type === 'popup_closed') return new GoogleDriveConsentCancelledError('its window was closed');
  if (type === 'popup_failed_to_open') return new GoogleDrivePopupBlockedError();
  return new Error(`Google OAuth error: ${type}`);
}
