'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from '@ui/components/locale-context';
import { ensureLocaleCookie } from '@ui/lib/locale-cookie';
import { browserLanguages, pickSupportedLocale } from '@ui/lib/locale-negotiation';
import { defaultLocale, languages, resolveLocale } from '@/blog/i18n/settings';
import { takeLegacyStoredLanguage } from '@/blog/utils/language';
import { useTranslation } from '@/blog/i18n/client';
import { useApiSetsEffects } from '@ui/hooks/use-api-sets-effects';
import type { IApiSetSwitch } from '@ui/lib/api-set-switch-toast';
import { translateApiSetTitles } from '@ui/lib/api-set-titles';
import { isLiteEnabled } from '@ui/config/lite';

export default function ClientEffects() {
  const router = useRouter();
  const { locale: renderedLocale } = useLocale();
  const { t } = useTranslation('common_blog');
  useApiSetsEffects({
    setTitles: translateApiSetTitles(t),
    describe: ({ node, selected, setTitle }: IApiSetSwitch) =>
      t('api_sets.node_unavailable', { selected, set: setTitle, node })
  });

  // The root layout marks lite accounts off by the server's setting; the browser's own may differ.
  useEffect(() => {
    if (isLiteEnabled()) delete document.documentElement.dataset.lite;
    else document.documentElement.dataset.lite = 'off';
  }, []);

  useEffect(() => {
    // Keeps a language only another app of the origin supports, so that app still shows it. Without
    // a cookie, the browser's language: the shared cache serves a first visit the default one.
    const locale = resolveLocale(
      ensureLocaleCookie(
        takeLegacyStoredLanguage() ?? pickSupportedLocale(browserLanguages(), languages) ?? defaultLocale
      )
    );
    // A language migrated or picked after the server rendered (Condenser, older builds' localStorage,
    // the browser's)
    if (locale !== renderedLocale) {
      document.documentElement.lang = locale;
      router.refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global handler for browser back/forward navigation in subdirectory deployments
  // This fixes issues when navigating back between different route handlers
  useEffect(() => {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
    if (basePath) {
      const handlePopState = () => {
        // Get the current path without basePath
        const pathWithoutBase = window.location.pathname.replace(basePath, '');

        // Force reload when navigating to/from user profile pages
        // This ensures the correct route handler is used
        if (pathWithoutBase.startsWith('/@')) {
          // Small timeout to let browser complete navigation first
          setTimeout(() => {
            window.location.replace(window.location.href);
          }, 0);
        }
      };

      window.addEventListener('popstate', handlePopState);
      return () => window.removeEventListener('popstate', handlePopState);
    }
  }, []);

  return null;
}
