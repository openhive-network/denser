'use client';

import { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@ui/components/dialog';
import { Button } from '@ui/components';
import { toast } from '@ui/components/hooks/use-toast';
import { Trans, useSharedTranslation } from '@ui/lib/i18n-client';
import { getLogger } from '@ui/lib/logging';
import { isUserCancelled } from '@ui/lib/user-cancelled';
import { isWalletRequestRejected } from '@smart-signer/lib/signer/wallet-request-rejected';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useSignIn } from '@smart-signer/lib/auth/use-sign-in';
import type { CondenserMigrationProfile } from '@smart-signer/lib/condenser-migration';
import {
  isCondenserLoginWaiting,
  useCondenserMigration,
  type CondenserLoginOffer
} from '@smart-signer/lib/use-condenser-migration';

const logger = getLogger('app');

// The account name keeps its own (left to right) direction in an RTL sentence
const ACCOUNT_COMPONENTS = { account: <bdi dir="ltr" /> };

/** `forgetting` while the user is asked to confirm it, in a dialog of its own */
type OfferState = 'asking' | 'signing-in' | 'forgetting' | 'failed';

// A stray tap outside must not put the offer off for a day
const keepOpenOnOutsideInteraction = (event: Event) => event.preventDefault();

interface CondenserLoginDialogProps {
  offer: CondenserLoginOffer;
  /** "Not now", or the dialog closed without an answer */
  onPutOff: () => void;
  /** Closes the notice: the user signed in, had the key forgotten, or read that the sign-in failed */
  onClose: () => void;
}

function CondenserLoginDialog({ offer, onPutOff, onClose }: CondenserLoginDialogProps) {
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const signIn = useSignIn();
  const [state, setState] = useState<OfferState>('asking');
  const continueButton = useRef<HTMLButtonElement>(null);
  const { login, loginType } = offer;
  const { username } = login;

  const accept = async () => {
    // Answered in another tab, or on a page this one was brought back from with the browser's Back button
    if (!isCondenserLoginWaiting(username)) {
      onClose();
      return;
    }
    setState('signing-in');
    try {
      // Signing the login needs wax and the signers: loaded only once the user accepted
      const { loginCondenserUser } = await import('@smart-signer/lib/condenser-login');
      await loginCondenserUser(login, loginType, (data) => signIn.mutateAsync({ data }));
      onClose();
    } catch (error) {
      // Keychain's cancel message is in the extension's language: only its code identifies it
      if (isWalletRequestRejected(error) || isUserCancelled(error)) {
        onPutOff();
        return;
      }
      logger.error(error, 'Condenser login failed for user %s', username);
      setState('failed');
    }
  };
  const forget = async () => {
    setState('forgetting');
    try {
      const { forgetSavedKeys } = await import('@smart-signer/lib/auth/key-protection-browser');
      if (await forgetSavedKeys(username)) {
        toast({ description: t('key_protection.forgotten'), variant: 'success' });
        onClose();
        return;
      }
    } catch (error) {
      logger.error(error, 'The key Condenser saved of %s was not forgotten', username);
    }
    setState('asking');
  };
  // Not on the first button, which forgets the key
  const focusContinue = (event: Event) => {
    event.preventDefault();
    continueButton.current?.focus();
  };
  const isSigningIn = state === 'signing-in';
  const onOpenChange = (open: boolean) => {
    if (open || isSigningIn) return;
    if (state === 'failed') onClose();
    else onPutOff();
  };
  // The notice can be the first thing on the page to need this namespace: render once it has loaded
  if (!ready) return null;

  return (
    <Dialog open={state !== 'forgetting'} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[500px]"
        onOpenAutoFocus={focusContinue}
        onInteractOutside={keepOpenOnOutsideInteraction}
        data-testid="condenser-login-notice"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans
              t={t}
              ns={SMART_SIGNER_NAMESPACE}
              i18nKey="condenser_login.title"
              values={{ username }}
              components={ACCOUNT_COMPONENTS}
            />
          </DialogTitle>
          <DialogDescription className="pt-2">{t('condenser_login.description')}</DialogDescription>
        </DialogHeader>
        {state === 'failed' ? (
          <>
            <p className="text-sm text-red-500" role="alert" data-testid="condenser-login-failed">
              {t('condenser_login.failed')}
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} data-testid="condenser-login-dismiss">
                {t('condenser_login.close_button')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            {login.postingWif && (
              <Button variant="ghost" onClick={forget} disabled={isSigningIn} data-testid="condenser-login-forget">
                {t('key_protection.forget_button')}
              </Button>
            )}
            <Button variant="outline" onClick={onPutOff} disabled={isSigningIn} data-testid="condenser-login-dismiss">
              {t('condenser_login.dismiss_button')}
            </Button>
            <Button ref={continueButton} onClick={accept} disabled={isSigningIn} data-testid="condenser-login-continue">
              {isSigningIn ? t('login_form.working') : t('condenser_login.continue_button')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Takes over the Condenser login, settings and data `profile` names, and asks whether to sign in with
 * that login, which stays saved until the user answered (`useCondenserMigration`). Shows nothing when
 * there is none.
 */
export function CondenserLoginNotice({ profile }: { profile: CondenserMigrationProfile }) {
  const { offer, putOffOffer, closeOffer } = useCondenserMigration(profile);
  if (!offer) return null;
  return <CondenserLoginDialog offer={offer} onPutOff={putOffOffer} onClose={closeOffer} />;
}
