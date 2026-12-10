'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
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
import { type IProfilePopStateWatch, watchProfilePopState } from './profile-pop-state';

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

  // In a subdirectory deployment a profile route needs its own handler, which a client-side
  // traversal to or from it does not reach.
  const pathname = usePathname();
  const profilePopStateRef = useRef<IProfilePopStateWatch | null>(null);
  useEffect(() => {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
    if (!basePath) return;
    const watch = watchProfilePopState(window, basePath, () => window.location.replace(window.location.href));
    profilePopStateRef.current = watch;
    return () => {
      watch.dispose();
      profilePopStateRef.current = null;
    };
  }, []);
  useEffect(() => {
    profilePopStateRef.current?.syncPath();
  }, [pathname]);

  return null;
}
