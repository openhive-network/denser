'use client';

import { useId } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@ui/components/alert-dialog';
import { useTranslation } from '@/blog/i18n/client';
import type { UnvouchedDevice } from './lite-authority-state';
import LiteDeviceConfirmList from './lite-device-confirm-list';

type Props = {
  /** The other devices the edit keeps; the dialog is open while there are some. */
  devices: UnvouchedDevice[];
  /** Called in the click, so the edit can open the signer popup. */
  onConfirm: () => void;
  onCancel: () => void;
};

/** Asks before the passkey signs an edit that keeps the account's other devices, listing them. */
export default function LiteDeviceConfirmDialog({ devices, onConfirm, onCancel }: Props) {
  const { t } = useTranslation('common_blog');
  const descriptionId = useId();
  const changeOpen = (open: boolean) => {
    if (!open) onCancel();
  };

  return (
    <AlertDialog open={devices.length > 0} onOpenChange={changeOpen}>
      <AlertDialogContent
        className="flex flex-col gap-4"
        aria-describedby={descriptionId}
        data-testid="lite-device-confirm-dialog"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t('lite_account.devices.confirm_title')}</AlertDialogTitle>
        </AlertDialogHeader>
        <LiteDeviceConfirmList devices={devices} descriptionId={descriptionId} />
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel data-testid="lite-device-confirm-cancel">
            {t('lite_account.devices.confirm_cancel')}
          </AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} data-testid="lite-device-confirm-continue">
            {t('lite_account.passkey.continue')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
