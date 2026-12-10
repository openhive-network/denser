'use client';

import { ReactNode, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTrigger, DialogTitle, DialogDescription } from '@ui/components/dialog';
import { VisuallyHidden } from '@radix-ui/react-visually-hidden';
import dynamic from 'next/dynamic';
import type { SignInFormRef } from '@smart-signer/components/auth/form';
import { SIGN_IN_DIALOG_CLASS } from '@smart-signer/components/auth/sign-in-form-shell';
import { StepHeadingContext, useStepHeading } from '@smart-signer/components/auth/step-heading';
import { KeyType } from '@smart-signer/types/common';
import { siteConfig } from '@ui/config/site';
import { useTranslation } from '@/blog/i18n/client';
import LiteLoginEntry from '@/blog/features/lite-account/lite-login-entry';
import { useCloseOnBack } from '@/blog/components/hooks/use-close-on-back';

// The sign-in form brings the signers, wax and the form validation: load it when the dialog opens.
const SignInForm = dynamic(() => import('@smart-signer/components/auth/form'), { ssr: false });
const LiteSignInDialog = dynamic(() => import('@/blog/features/lite-account/lite-sign-in-dialog'), {
  ssr: false
});

interface DialogLoginProps {
  /** The trigger; omit it to open the dialog only through `open` */
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The key to sign in with */
  keyType?: KeyType;
  /** The account to sign in; defaults to the last one signed in */
  username?: string;
  /** Opens on the "Passkey signer" sign-in */
  passkey?: boolean;
}

function DialogLogin({
  children,
  open,
  onOpenChange,
  keyType = KeyType.posting,
  username,
  passkey = false
}: DialogLoginProps) {
  const { t } = useTranslation('common_blog');
  const signInFormRef = useRef<SignInFormRef>(null);
  // Uncontrolled (trigger only) the dialog keeps its own state, so it can close itself for the lite sign-in.
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const [isLiteSignInOpen, setIsLiteSignInOpen] = useState(false);
  const handingOffRef = useRef(false);
  const stepHeading = useStepHeading();

  async function onComplete(_username: string) {
    onOpenChange?.(false);
  }

  const handleOpenChange = async (nextOpen: boolean) => {
    setOwnOpen(nextOpen);
    onOpenChange?.(nextOpen);
    if (!nextOpen) {
      await signInFormRef?.current?.cancel();
    }
  };

  const closeOnBack = () => {
    void handleOpenChange(false);
  };
  useCloseOnBack(isOpen, closeOnBack);

  const openLiteSignIn = () => {
    handingOffRef.current = true;
    setIsLiteSignInOpen(true);
    void handleOpenChange(false);
  };

  // Focus would go back to the trigger, away from the lite sign-in dialog opening in its place.
  const onCloseAutoFocus = (event: Event) => {
    if (!handingOffRef.current) return;
    handingOffRef.current = false;
    event.preventDefault();
  };

  return (
    <>
      <Dialog modal={true} open={isOpen} onOpenChange={handleOpenChange}>
        {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
        <DialogContent
          className={SIGN_IN_DIALOG_CLASS}
          data-testid="login-dialog"
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={onCloseAutoFocus}
          closeLabel={t('global.close')}
          {...stepHeading.contentProps}
        >
          {/* Names the dialog until the form shows a step, whose heading names it then */}
          {stepHeading.shown ? null : (
            <VisuallyHidden>
              <DialogTitle>{t('login_form.dialog_title')}</DialogTitle>
              <DialogDescription>{t('login_form.dialog_description')}</DialogDescription>
            </VisuallyHidden>
          )}
          <StepHeadingContext.Provider value={stepHeading.target}>
            <SignInForm
              ref={signInFormRef}
              preferredKeyTypes={[keyType]}
              username={username}
              passkey={passkey}
              onComplete={onComplete}
              authenticateOnBackend={siteConfig.loginAuthenticateOnBackend}
            />
          </StepHeadingContext.Provider>
          <LiteLoginEntry onSignIn={openLiteSignIn} />
        </DialogContent>
      </Dialog>
      {isLiteSignInOpen ? <LiteSignInDialog open onOpenChange={setIsLiteSignInOpen} /> : null}
    </>
  );
}

export default DialogLogin;
