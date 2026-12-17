import { useId } from 'react';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import type { RememberKey } from '@smart-signer/components/password-form';

const REMEMBER_KEY_CHOICES: { value: Exclude<RememberKey, ''>; label: string; testId: string }[] = [
  { value: 'tab', label: 'password_form.remember_key_tab_label', testId: 'remember-key-tab' },
  { value: 'device', label: 'password_form.remember_key_device_label', testId: 'remember-key-device' }
];

/**
 * How long a WIF key the user signs in or signs with is kept: two boxes for one choice, ticking one
 * unticks the other, none ticked keeping it for no longer than the signature.
 */
export function RememberKeyChoices({ value, onChange }: { value: RememberKey; onChange: (value: RememberKey) => void }) {
  const { t } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const id = useId();

  return (
    <fieldset className="mb-5 flex flex-col gap-2 py-1">
      {REMEMBER_KEY_CHOICES.map(({ value: choice, label, testId }) => (
        <div key={choice} className="flex items-center">
          <input
            id={`remember-key-${choice}-${id}`}
            type="checkbox"
            className="h-4 w-4 rounded-lg border border-gray-300 focus:outline-hidden"
            checked={value === choice}
            onChange={(event) => onChange(event.target.checked ? choice : '')}
            data-testid={testId}
          />
          <label
            htmlFor={`remember-key-${choice}-${id}`}
            className="ml-2 flex items-center text-sm font-medium text-gray-900 dark:text-slate-300"
          >
            {t(label)}
          </label>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">{t('password_form.remember_key_hint')}</p>
    </fieldset>
  );
}
