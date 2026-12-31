import type { i18n, TFunction } from 'i18next';

/**
 * The call options that change which text i18next finds or how it treats it. A call with one of them,
 * or with any `defaultValue*`, goes to i18next; every other option is a value for the text.
 */
const LOOKUP_OPTIONS = new Set([
  'appendNamespaceToCIMode',
  'applyPostProcessor',
  'context',
  'count',
  'fallbackLng',
  'ignoreJSONStructure',
  'interpolation',
  'joinArrays',
  'keyPrefix',
  'keySeparator',
  'lng',
  'lngs',
  'missingInterpolationHandler',
  'missingKeyNoValueFallbackToKey',
  'nest',
  'ns',
  'nsSeparator',
  'ordinal',
  'postProcess',
  'replace',
  'returnDetails',
  'returnObjects',
  'skipInterpolation'
]);
const DEFAULT_VALUE_PREFIX = 'defaultValue';
const NAMESPACE_SEPARATOR = ':';
const INTERPOLATION_PREFIX = '{{';
const NESTING_PREFIX = '$t(';

type Values = Record<string, unknown>;

/** Whether the second argument of a `t` call is only values for the text, or left out. */
function isOnlyValues(options: unknown): options is object | undefined {
  if (options === undefined) return true;
  if (typeof options !== 'object' || options === null) return false;
  for (const name in options) {
    if (LOOKUP_OPTIONS.has(name) || name.startsWith(DEFAULT_VALUE_PREFIX)) return false;
  }
  return true;
}

/**
 * The texts of `instance` found so far, by language, namespace and key: never a text with values
 * filled in, and no misses, so it holds at most what the locale files hold.
 */
function createTextCache(instance: i18n) {
  const texts = new Map<string, Map<string, Map<string, string>>>();
  let store: i18n['store'] | undefined;

  /** A repeated `init` replaces the store, whose texts and events are then the ones that count. */
  function followStore(): void {
    store = instance.store;
    texts.clear();
    store.on('added', () => texts.clear());
    store.on('removed', () => texts.clear());
  }

  /**
   * The text when i18next's first lookup, the requested language and namespace, has it and it nests
   * no other key. Anything else (a fallback, a miss, an object) is left to i18next, which reports it.
   */
  function read(language: string, namespace: string, key: string): string | undefined {
    if (key.includes(NAMESPACE_SEPARATOR)) return undefined;
    if (instance.services.languageUtils.toResolveHierarchy(language)[0] !== language) return undefined;
    const text: unknown = instance.getResource(language, namespace, key);
    return typeof text === 'string' && text && !text.includes(NESTING_PREFIX) ? text : undefined;
  }

  return function getText(language: string, namespace: string, key: string): string | undefined {
    if (store !== instance.store) followStore();
    const cached = texts.get(language)?.get(namespace)?.get(key);
    if (cached !== undefined) return cached;
    const text = read(language, namespace, key);
    if (text === undefined) return undefined;
    const namespaces = texts.get(language) ?? new Map<string, Map<string, string>>();
    const keys = namespaces.get(namespace) ?? new Map<string, string>();
    texts.set(language, namespaces.set(namespace, keys.set(key, text)));
    return text;
  };
}

/**
 * Makes the `t` functions `instance.getFixedT` returns, react-i18next's `useTranslation` ones
 * included, answer repeated lookups from a cache instead of resolving the key again. Their output is
 * i18next's own: a text is cached as the locale file has it, values are interpolated by i18next's
 * interpolator on each call, the language is the one that applies to that call, and a call the cache
 * cannot answer for certain (plurals, context, nesting, default values, fallbacks, missing keys)
 * goes to i18next unchanged.
 *
 * Call it after `instance.init`. It relies on the default separators, `{{ }}` interpolation and
 * `skipOnVariables`, and skips post processors, so the only one the instance may have is
 * `reportFallbacks`, which has nothing to do for a text found in the requested language.
 */
export function cacheLookups(instance: i18n): void {
  const getText = createTextCache(instance);
  const getFixedT = instance.getFixedT.bind(instance);

  function interpolate(text: string, language: string, values: object | undefined, fixed: Values): string {
    const options = { ...values, ...fixed };
    return instance.services.interpolator.interpolate(text, options, language, options);
  }

  function getCachedT(...args: Parameters<i18n['getFixedT']>): TFunction {
    const uncachedT = getFixedT(...args);
    const [lng, ns, keyPrefix] = args;
    if (typeof ns !== 'string' || keyPrefix || Array.isArray(lng)) return uncachedT;
    const namespace: string = ns;
    const fixedLanguage = typeof lng === 'string' ? lng : undefined;
    // What i18next's own `t` adds to the options, which a text or a formatter can read
    const fixed: Values = {
      lng: fixedLanguage,
      lngs: typeof lng === 'string' ? undefined : lng,
      ns,
      keyPrefix
    };

    function cachedT(...call: Parameters<TFunction>): unknown {
      const [key, values] = call;
      if (typeof key !== 'string' || call.length > 2 || !isOnlyValues(values)) return uncachedT(...call);
      const language = fixedLanguage || instance.language;
      const text = language ? getText(language, namespace, key) : undefined;
      if (text === undefined) return uncachedT(...call);
      if (!text.includes(INTERPOLATION_PREFIX)) return text;
      return interpolate(text, language, values, fixed);
    }
    // `Trans` and i18next read `lng`, `ns` and `keyPrefix` from the function
    return Object.assign(cachedT, uncachedT);
  }

  instance.getFixedT = getCachedT;
}
