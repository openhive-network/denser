/* The settings of a sign-in kept in this browser, shown on the signed-in account's own settings page */
import { FC, ReactNode } from 'react';
import { Card } from '@ui/components/card';
import { cn } from '@ui/lib/utils';
import { Separator } from '@ui/components/separator';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import SafeStorageSessionNote from '@smart-signer/components/safe-storage-session-note';
import ActiveCheckSetting from '@smart-signer/components/active-check-setting';
import PasskeyUnlockSetting from '@smart-signer/components/passkey-unlock-setting';
import { LoginType, type User } from '@smart-signer/types/common';

interface ThisDeviceSectionProps {
  user: User;
  /** The app's control for the key the session lacks; null when it has none to offer */
  keyAction: ReactNode;
  className?: string;
}

/**
 * Whether a safe-storage session's keys are locked, the question before active- and owner-key
 * operations, biometric unlock on this device and `keyAction`, each where it applies. Nothing for a
 * session with none of them, as one signing through an external signer.
 */
const ThisDeviceSection: FC<ThisDeviceSectionProps> = ({ user, keyAction, className }) => {
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  if (!ready || (user.loginType !== LoginType.hbauth && !keyAction)) return null;

  return (
    <Card className={cn('flex flex-col gap-4 p-4 text-sm', className)} data-testid="this-device-section">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{t('this_device.title')}</h2>
        <p className="text-muted-foreground">{t('this_device.description')}</p>
      </div>
      <Separator />
      <SafeStorageSessionNote user={user} />
      <ActiveCheckSetting user={user} />
      <PasskeyUnlockSetting user={user} />
      {keyAction}
    </Card>
  );
};

export default ThisDeviceSection;
