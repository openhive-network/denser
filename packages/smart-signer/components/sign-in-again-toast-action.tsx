'use client';

import { ToastAction } from '@ui/components/toast';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { requestSignInAgain, SignInAgainRequest } from '@smart-signer/lib/auth/sign-in-again';

/** The toast's action opening the sign-in dialog for `username` with `keyType` */
export function SignInAgainToastAction({ username, keyType }: SignInAgainRequest) {
  const { t } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const label = t('broadcast_error.sign_in_again');
  const onClick = () => requestSignInAgain({ username, keyType });
  return (
    <ToastAction altText={label} onClick={onClick} data-testid="sign-in-again-toast-action">
      {label}
    </ToastAction>
  );
}
