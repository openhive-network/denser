'use client';

import { useEffect, useState } from 'react';
import i18next, { type InitOptions } from 'i18next';
import { initReactI18next, useTranslation as useTranslationOrg } from 'react-i18next';
import resourcesToBackend from 'i18next-resources-to-backend';
import { isServer } from '@tanstack/react-query';
import { useLocale } from '@ui/components/locale-context';
import { readLocaleCookie } from '@ui/lib/locale-cookie';
import { addI18nFormatters, I18N_INTERPOLATION } from '@ui/lib/i18n-interpolation';
import { withPseudoLocaleLoader } from '@ui/lib/pseudo-locale';
import { reportFallbacks } from '@ui/lib/i18n-fallback-report';
import { cacheLookups } from '@ui/lib/i18n-lookup-cache';
import { reportFallbackToSentry } from '@ui/lib/i18n-fallback-sentry';
import env from '@beam-australia/react-env';

export { Trans } from '@ui/lib/i18n-trans';
/**
 * react-i18next's hook on the app's i18next instance, for shared packages: the namespace must be one
 * the app's `NamespaceLoader` can load.
 */
export { useTranslation as useSharedTranslation } from 'react-i18next';

/** The app's `i18n/settings` module. */
interface I18nSettings {
  languages: string[];
  defaultLocale: string;
  cookieName: string;
  getOptions: (lng: string) => InitOptions;
}

/** Loads one namespace of one language; the import has to live in the app that owns the locale files. */
type NamespaceLoader = (language: string, namespace: string) => Promise<unknown>;

/**
 * Initializes the app's i18next instance and returns its `useTranslation` hook.
 * The server resolves the language from `LocaleProvider` (set by the root layout from the
 * cookie), the browser from the language cookie.
 */
export function createI18nClient(
  { languages, defaultLocale, cookieName, getOptions }: I18nSettings,
  loadNamespace: NamespaceLoader
) {
  /**
   * Reads the language from `document.cookie`, the copy the server resolves. Client-only: during SSR
   * the language comes from `LocaleProvider`, set by the root layout.
   * Returns the language code or empty string if not found
   */
  const getLanguageFromCookie = (): string => readLocaleCookie(cookieName);

  function getInitialLanguage(): string {
    if (typeof document === 'undefined') {
      return defaultLocale;
    }
    const htmlLang = document.documentElement.lang;
    if (htmlLang && languages.includes(htmlLang)) {
      return htmlLang;
    }
    const cookieLang = getLanguageFromCookie();
    if (cookieLang && languages.includes(cookieLang)) {
      return cookieLang;
    }
    return defaultLocale;
  }

  // On the server this instance renders client components, which the browser renders again on
  // hydration with the same keys: the browser reports them, with the page's route. Server-only
  // translations (createI18nServer) are reported by the server.
  const fallbackReport =
    !isServer && env('SENTRY_DSN')
      ? reportFallbacks(i18next, (fallback) => reportFallbackToSentry(fallback, window.location.pathname))
      : {};

  i18next
    .use(initReactI18next)
    .use(resourcesToBackend(withPseudoLocaleLoader(loadNamespace)))
    .init({
      ...getOptions(getInitialLanguage()),
      ...fallbackReport,
      interpolation: I18N_INTERPOLATION,
      detection: {
        order: ['cookie', 'path', 'htmlTag', 'navigator'],
        cookieName
      },
      // The server shares one instance across requests of every language, so it keeps
      // them all; the browser only needs `lng` (and its fallback), and other
      // languages are fetched by `changeLanguage` when the user switches.
      preload: isServer ? languages : false
    });
  addI18nFormatters(i18next);
  // A server process renders the same texts for every request; a browser renders few of them again.
  // `typeof window`, not `isServer`: the bundler only resolves the former, and so leaves the cache out
  // of the browser's scripts
  if (typeof window === 'undefined') cacheLookups(i18next);

  function useTranslation(ns: string, options?: Parameters<typeof useTranslationOrg>[1]) {
    const { locale } = useLocale();
    const cookieLng = getLanguageFromCookie();
    const lng = isServer ? locale : languages.includes(cookieLng) ? cookieLng : defaultLocale;
    const ret = useTranslationOrg(ns, options);

    const { i18n } = ret;
    if (isServer && lng && i18n.resolvedLanguage !== lng) {
      i18n.changeLanguage(lng);
    } else {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const [activeLng, setActiveLng] = useState(i18n.resolvedLanguage);
      // eslint-disable-next-line react-hooks/rules-of-hooks
      useEffect(() => {
        if (activeLng === i18n.resolvedLanguage) return;
        setActiveLng(i18n.resolvedLanguage);
      }, [activeLng, i18n.resolvedLanguage]);
      // eslint-disable-next-line react-hooks/rules-of-hooks
      useEffect(() => {
        if (!lng || i18n.resolvedLanguage === lng) return;
        i18n.changeLanguage(lng);
      }, [lng, i18n]);
    }
    return ret;
  }

  return { useTranslation };
}
