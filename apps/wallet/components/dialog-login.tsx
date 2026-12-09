import { ReactNode, useRef } from 'react';
import { Dialog, DialogContent, DialogTrigger } from '@ui/components/dialog';
import dynamic from 'next/dynamic';
import type { SignInFormRef } from '@smart-signer/components/auth/form';
import { SIGN_IN_DIALOG_CLASS } from '@smart-signer/components/auth/sign-in-form-shell';
import { StepHeadingContext, useStepHeading } from '@smart-signer/components/auth/step-heading';
import { KeyType } from '@smart-signer/types/common';
import { siteConfig } from '@ui/config/site';
import { useTranslation } from '@/wallet/i18n/client';

// The sign-in form brings the signers, wax and the form validation: load it when the dialog opens.
const SignInForm = dynamic(() => import('@smart-signer/components/auth/form'), { ssr: false });

interface DialogLoginProps {
  /** The trigger; omit it to open the dialog only through `open` */
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The key to sign in with */
  keyType?: KeyType;
  /** The account to sign in; defaults to the last one signed in */
  username?: string;
}

function DialogLogin({ children, open, onOpenChange, keyType = KeyType.active, username }: DialogLoginProps) {
  const { t } = useTranslation('common_wallet');
  const signInFormRef = useRef<SignInFormRef>(null);
  const stepHeading = useStepHeading();

  async function onComplete(_username: string) {
    onOpenChange?.(false);
  }

  return (
    <Dialog
      modal={true}
      open={open}
      onOpenChange={async (isOpen) => {
        onOpenChange?.(isOpen);
        if (!isOpen) {
          await signInFormRef?.current?.cancel();
        }
      }}
    >
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      <DialogContent
        className={SIGN_IN_DIALOG_CLASS}
        data-testid="login-dialog"
        onInteractOutside={(e) => e.preventDefault()}
        closeLabel={t('global.close')}
        {...stepHeading.contentProps}
      >
        <StepHeadingContext.Provider value={stepHeading.target}>
          <SignInForm
            ref={signInFormRef}
            preferredKeyTypes={[keyType]}
            username={username}
            onComplete={onComplete}
            authenticateOnBackend={siteConfig.loginAuthenticateOnBackend}
          />
        </StepHeadingContext.Provider>
      </DialogContent>
    </Dialog>
  );
}

export default DialogLogin;
