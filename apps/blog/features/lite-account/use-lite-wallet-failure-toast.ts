'use client';

import { useCallback } from 'react';
import { toast } from '@ui/components/hooks/use-toast';
import { useTranslation } from '@/blog/i18n/client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { liteWalletFailureMessage } from './lite-wallet-errors';

/**
 * Explains a lite action that the Safe Storage unlock step stopped: toasts hb-auth's refusal in the
 * page's language (says nothing when the guest cancelled) and returns true; false for any other
 * failure, which the caller explains as before.
 */
export function useLiteWalletFailureToast() {
  const { t, i18n } = useTranslation('common_blog');
  return useCallback(
    (error: unknown): boolean => {
      const untranslated = liteWalletFailureMessage(error, (key) => key);
      if (untranslated === undefined) return false;
      if (untranslated === null) return true;
      // The namespace loads with the first refusal to explain, not with every page that offers a lite action
      void i18n.loadNamespaces(SMART_SIGNER_NAMESPACE).then(() => {
        const message = liteWalletFailureMessage(error, i18n.getFixedT(null, SMART_SIGNER_NAMESPACE)) ?? untranslated;
        toast({ title: t('lite_account.safe_storage.unlock_failed_title'), description: message, variant: 'destructive' });
      });
      return true;
    },
    [t, i18n]
  );
}
