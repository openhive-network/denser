'use client';

import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';

/** Tells a signed-in user an operation was stopped because the session it started in, of any account, ended. */
export function SignInChangedMessage() {
  // The error toast can be the first thing on the page to need this namespace: render once it has loaded
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  if (!ready) return null;
  return (
    <p className="font-semibold text-white" data-testid="sign-in-changed-message">
      {t('broadcast_error.sign_in_changed')}
    </p>
  );
}
