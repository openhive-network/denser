'use client';

import { useTranslation } from '@/blog/i18n/client';
import { formatChainDate, type UnvouchedDevice } from './lite-authority-state';

/**
 * The account's other devices an authority edit keeps, by label, key and validity: what the user
 * confirms before the owner or the passkey signs them back in. Nothing when there are none.
 */
export default function LiteDeviceConfirmList({
  devices,
  descriptionId
}: {
  devices: UnvouchedDevice[];
  /** The id of the explanation, for a dialog it describes. */
  descriptionId?: string;
}) {
  const { t, i18n } = useTranslation('common_blog');
  if (!devices.length) return null;

  return (
    <div className="flex flex-col gap-1" data-testid="lite-device-confirm">
      <p className="text-sm" id={descriptionId}>
        {t('lite_account.devices.confirm_description')}
      </p>
      <ul className="divide-y">
        {devices.map((device) => (
          <li
            key={device.key}
            className="flex min-w-0 flex-col py-2"
            data-testid="lite-device-confirm-row"
            data-key={device.key}
          >
            <span className="font-medium">{device.label ?? t('lite_account.devices.unlabelled')}</span>
            <span className="text-xs text-muted-foreground">
              {device.expires
                ? t(device.active ? 'lite_account.devices.valid_until' : 'lite_account.devices.expired_on', {
                    date: formatChainDate(device.expires, i18n.language)
                  })
                : t('lite_account.devices.no_expiry')}
            </span>
            <span className="truncate font-mono text-xs text-muted-foreground" translate="no">
              {device.key}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
