import { cookies } from 'next/headers';
import { createInstance, type InitOptions, type TFunction } from 'i18next';
import resourcesToBackend from 'i18next-resources-to-backend';
import env from '@beam-australia/react-env';
import { addI18nFormatters, I18N_INTERPOLATION } from '@ui/lib/i18n-interpolation';
import { withPseudoLocaleLoader } from '@ui/lib/pseudo-locale';
import { reportFallbacks } from '@ui/lib/i18n-fallback-report';
import { cacheLookups } from '@ui/lib/i18n-lookup-cache';
import { reportFallbackToSentry } from '@ui/lib/i18n-fallback-sentry';

/** The app's `i18n/settings` module. */
interface I18nSettings {
  languages: string[];
  defaultLocale: string;
  cookieName: string;
  getOptions: (lng: string, ns: string) => InitOptions;
}

/** Loads one namespace of one language; the import has to live in the app that owns the locale files. */
type NamespaceLoader = (language: string, namespace: string) => Promise<unknown>;

/**
 * Returns the app's `getTranslation` for server code (server components, `generateMetadata`), where the
 * client's `useTranslation` hook cannot run. The language is the request's language cookie, resolved
 * against `languages` as the root layout does.
 */
export function createI18nServer(
  { languages, defaultLocale, cookieName, getOptions }: I18nSettings,
  loadNamespace: NamespaceLoader
) {
  // Locale files do not change at runtime, so one initialized instance per language and namespace
  // serves every request.
  const instances = new Map<string, Promise<TFunction>>();

  function getFixedT(lng: string, ns: string): Promise<TFunction> {
    const cacheKey = `${lng}:${ns}`;
    let pending = instances.get(cacheKey);
    if (!pending) {
      const instance = createInstance();
      // The instance serves every request, so a key is reported once per server process. The event
      // carries the request the SDK has in scope rather than a route of its own.
      const fallbackReport = env('SENTRY_DSN') ? reportFallbacks(instance, (fallback) => reportFallbackToSentry(fallback)) : {};
      pending = instance
        .use(resourcesToBackend(withPseudoLocaleLoader(loadNamespace)))
        .init({
          ...getOptions(lng, ns),
          ...fallbackReport,
          interpolation: I18N_INTERPOLATION
        })
        .then(() => {
          addI18nFormatters(instance);
          cacheLookups(instance);
          return instance.getFixedT(lng, ns);
        });
      instances.set(cacheKey, pending);
    }
    return pending;
  }

  async function getTranslation(ns: string): Promise<{ t: TFunction; locale: string }> {
    const cookieValue = (await cookies()).get(cookieName)?.value;
    const locale = cookieValue && languages.includes(cookieValue) ? cookieValue : defaultLocale;
    return { t: await getFixedT(locale, ns), locale };
  }

  return { getTranslation };
}
