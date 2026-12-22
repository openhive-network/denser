'use client';

import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';

/** Tells the user the Google Drive sign-in has ended and could not be made again, so they sign in again. */
export function GoogleDriveSessionEndedMessage() {
  // The error toast can be the first thing on the page to need this namespace: render once it has loaded
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  if (!ready) return null;
  return (
    <p className="font-semibold text-white" data-testid="google-drive-session-ended-message">
      {t('broadcast_error.google_drive_session_ended')}
    </p>
  );
}
