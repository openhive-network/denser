'use client';

import { useCallback, useState } from 'react';
import { KeyType, type User } from '@smart-signer/types/common';
import { missingKeyType } from '@smart-signer/lib/auth/login-authority';
import { useLoginAuthority } from '@smart-signer/lib/auth/use-login-authority';
import { useAddSafeStorageKey } from '@smart-signer/lib/auth/use-add-safe-storage-key';
import ThisDeviceSection from '@smart-signer/components/this-device-section';
import DialogLogin from '@/wallet/components/dialog-login';
import LoginKeyAction from './login-key-action';

/**
 * The "This device" section of the signed-in account's Keys & Permissions page. It reads the keys
 * safe storage holds, which starts safe storage, as How you sign on the same page does.
 */
const ThisDevice = ({ user }: { user: User }) => {
  const { authority, isPending } = useLoginAuthority(user);
  const addKey = useAddSafeStorageKey(user);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  // Kept when the dialog closes, so its content does not change while it animates out
  const [loginKeyType, setLoginKeyType] = useState<KeyType>();
  const openKeyLogin = useCallback((keyType: KeyType) => {
    setLoginKeyType(keyType);
    setIsLoginOpen(true);
  }, []);
  // Until the stored keys are read, the session's own key alone would tell the others missing
  const keyAction =
    !isPending && missingKeyType(authority) ? (
      <LoginKeyAction authority={authority} onSwitchKey={openKeyLogin} onAddKey={addKey} />
    ) : null;

  return (
    <>
      <ThisDeviceSection user={user} keyAction={keyAction} className="drop-shadow-xl dark:bg-background/95 dark:text-white" />
      <DialogLogin open={isLoginOpen} onOpenChange={setIsLoginOpen} username={user.username} keyType={loginKeyType} />
    </>
  );
};

export default ThisDevice;
