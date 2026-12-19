'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@ui/components/dialog';
import { Button } from '@ui/components';
import { Trans, useSharedTranslation } from '@ui/lib/i18n-client';
import { getLogger } from '@ui/lib/logging';
import { isUserCancelled } from '@ui/lib/user-cancelled';
import { isWalletRequestRejected } from '@smart-signer/lib/signer/wallet-request-rejected';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useSignIn } from '@smart-signer/lib/auth/use-sign-in';
import { LoginType } from '@smart-signer/types/common';
import type { CondenserMigrationProfile } from '@smart-signer/lib/condenser-migration';
import { useCondenserMigration, type CondenserLoginOffer } from '@smart-signer/lib/use-condenser-migration';
import { RememberKeyChoices } from '@smart-signer/components/remember-key-choices';
import type { RememberKey } from '@smart-signer/components/password-form';

const logger = getLogger('app');

// The account name keeps its own (left to right) direction in an RTL sentence
const ACCOUNT_COMPONENTS = { account: <bdi dir="ltr" /> };

type SignInState = 'asking' | 'signing-in' | 'failed';

// Condenser kept these users' login on the device ("Keep me logged in" is how its entry was saved)
const DEFAULT_REMEMBER_KEY: RememberKey = 'device';

// Condenser's entry is gone once the notice shows: a stray tap must not end the takeover
const keepOpenOnOutsideInteraction = (event: Event) => event.preventDefault();

function CondenserLoginDialog({ offer, onClose }: { offer: CondenserLoginOffer; onClose: () => void }) {
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const signIn = useSignIn();
  const [rememberKey, setRememberKey] = useState<RememberKey>(DEFAULT_REMEMBER_KEY);
  const [state, setState] = useState<SignInState>('asking');
  const { login, loginType } = offer;

  const accept = async () => {
    setState('signing-in');
    try {
      // Signing the login needs wax and the signers: loaded only once the user accepted
      const { loginCondenserUser } = await import('@smart-signer/lib/condenser-login');
      await loginCondenserUser(login, loginType, rememberKey, (data) => signIn.mutateAsync({ data }));
      onClose();
    } catch (error) {
      // Keychain's cancel message is in the extension's language: only its code identifies it
      if (isWalletRequestRejected(error) || isUserCancelled(error)) {
        onClose();
        return;
      }
      logger.error(error, 'Condenser login failed for user %s', login.username);
      setState('failed');
    }
  };
  const onOpenChange = (open: boolean) => {
    if (!open && state !== 'signing-in') onClose();
  };
  // The notice can be the first thing on the page to need this namespace: render once it has loaded
  if (!ready) return null;

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[500px]"
        onInteractOutside={keepOpenOnOutsideInteraction}
        data-testid="condenser-login-notice"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans
              t={t}
              ns={SMART_SIGNER_NAMESPACE}
              i18nKey="condenser_login.title"
              values={{ username: login.username }}
              components={ACCOUNT_COMPONENTS}
            />
          </DialogTitle>
          <DialogDescription className="pt-2">{t('condenser_login.description')}</DialogDescription>
        </DialogHeader>
        {loginType === LoginType.wif && state !== 'failed' && (
          <RememberKeyChoices value={rememberKey} onChange={setRememberKey} />
        )}
        {state === 'failed' && (
          <p className="text-sm text-red-500" role="alert" data-testid="condenser-login-failed">
            {t('condenser_login.failed')}
          </p>
        )}
        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button
            variant="outline"
            onClick={onClose}
            disabled={state === 'signing-in'}
            data-testid="condenser-login-dismiss"
          >
            {state === 'failed' ? t('condenser_login.close_button') : t('condenser_login.dismiss_button')}
          </Button>
          {state !== 'failed' && (
            <Button onClick={accept} disabled={state === 'signing-in'} data-testid="condenser-login-continue">
              {state === 'signing-in' ? t('login_form.working') : t('condenser_login.continue_button')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Takes over the Condenser login, settings and data `profile` names on the first page load, and asks
 * once whether to sign in with that login. Shows nothing when there is none.
 */
export function CondenserLoginNotice({ profile }: { profile: CondenserMigrationProfile }) {
  const { offer, closeOffer } = useCondenserMigration(profile);
  if (!offer) return null;
  return <CondenserLoginDialog offer={offer} onClose={closeOffer} />;
}
