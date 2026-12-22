/* The "This device" setting of a safe-storage session: whether active-key operations ask every time */
import { FC, useId, useState } from 'react';
import { Switch } from '@ui/components/switch';
import { Label } from '@ui/components/label';
import { toast } from '@ui/components/hooks/use-toast';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { getLogger } from '@ui/lib/logging';
import { isUserCancelled } from '@ui/lib/user-cancelled';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useActiveCheckSetting } from '@smart-signer/lib/auth/use-active-check-setting';
import { changeActiveCheck } from '@smart-signer/lib/auth/change-active-check';
import { LoginType, type User } from '@smart-signer/types/common';

const logger = getLogger('app');

const ActiveCheckSetting: FC<{ user: User }> = ({ user }) => {
  const { t, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const id = useId();
  const [isChanging, setIsChanging] = useState(false);
  const isSafeStorage = user.loginType === LoginType.hbauth;
  const [requireActiveCheck, setRequireActiveCheck] = useActiveCheckSetting(isSafeStorage ? user.username : undefined);

  if (!isSafeStorage || requireActiveCheck === undefined || !ready) return null;

  const toggle = async () => {
    const changed = !requireActiveCheck;
    setIsChanging(true);
    try {
      await changeActiveCheck(user.username, changed);
      setRequireActiveCheck(changed);
      toast({
        description: t(changed ? 'active_check.turned_on' : 'active_check.turned_off'),
        variant: 'success'
      });
    } catch (error) {
      if (isUserCancelled(error)) return;
      logger.error(error, 'Changing the check before active-key operations of %s failed', user.username);
      toast({ description: t('active_check.change_failed'), variant: 'destructive' });
    } finally {
      setIsChanging(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={id} className="font-normal leading-normal">
        {t('active_check.label')}
      </Label>
      <Switch
        id={id}
        checked={requireActiveCheck}
        disabled={isChanging}
        onCheckedChange={toggle}
        data-testid="active-check-setting"
      />
    </div>
  );
};

export default ActiveCheckSetting;
