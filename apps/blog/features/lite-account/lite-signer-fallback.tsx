'use client';

import { configuredPasskeySigners } from '@ui/config/public-vars';
import { useTranslation } from '@/blog/i18n/client';
import LiteSignerPicker from './lite-signer-picker';
import type { LiteSignerChoice } from './use-lite-signer-choice';

type Props = { choice: LiteSignerChoice; disabled?: boolean };

/**
 * The signer of an account whose recorded one is not trusted: a notice naming the recorded host,
 * then the configured signers to pick from (none preselected), shown when there are several.
 */
export default function LiteSignerFallback({ choice, disabled }: Props) {
  const { t } = useTranslation('common_blog');

  return (
    <>
      {choice.untrustedHost ? (
        <p className="break-words text-sm text-destructive" role="status" data-testid="lite-signer-not-configured">
          {t('lite_account.passkey.signer_not_configured', {
            host: choice.untrustedHost,
            interpolation: { escapeValue: false }
          })}
        </p>
      ) : null}
      <LiteSignerPicker
        signers={configuredPasskeySigners}
        value={choice.picked ?? ''}
        onValueChange={choice.setPicked}
        disabled={disabled}
      />
    </>
  );
}
