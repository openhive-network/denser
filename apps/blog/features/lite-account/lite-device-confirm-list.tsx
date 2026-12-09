'use client';

import { useTranslation } from '@/blog/i18n/client';
import { formatChainDate, type UnvouchedDevice } from './lite-authority-state';

/**
 * The account's other devices an authority edit keeps, by key, reported label and validity: what
 * the user confirms before the owner or the passkey signs them back in. The gateway reports each
 * label and expiry and this browser cannot check them, so only the key, shown whole, identifies a
 * device. Nothing when there are none.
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
      <p
        className="text-destructive text-sm font-medium"
        role="note"
        data-testid="lite-device-confirm-unverified"
      >
        {t('lite_account.devices.confirm_unverified')}
      </p>
      <ul className="divide-y">
        {devices.map((device) => (
          <li
            key={device.key}
            className="flex min-w-0 flex-col py-2"
            data-testid="lite-device-confirm-row"
            data-key={device.key}
          >
            <span
              className="break-all font-mono text-sm font-medium"
              translate="no"
              data-testid="lite-device-confirm-key"
            >
              {device.key}
            </span>
            <span
              className="text-muted-foreground break-words text-xs"
              data-testid="lite-device-confirm-label"
            >
              {device.label
                ? t('lite_account.devices.reported_label', {
                    label: device.label,
                    interpolation: { escapeValue: false }
                  })
                : t('lite_account.devices.unlabelled')}
            </span>
            {device.expires ? (
              <span className="text-muted-foreground text-xs">
                {t(device.active ? 'lite_account.devices.valid_until' : 'lite_account.devices.expired_on', {
                  date: formatChainDate(device.expires, i18n.language)
                })}
              </span>
            ) : (
              <span
                className="text-destructive text-xs font-medium"
                data-testid="lite-device-confirm-never-expires"
              >
                {t('lite_account.devices.never_expires')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
