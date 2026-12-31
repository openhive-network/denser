import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance, type i18n, type InitOptions, type TFunction } from 'i18next';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { reportFallbacks, type I18nFallback } from './i18n-fallback-report.ts';
import { addI18nFormatters, I18N_INTERPOLATION } from './i18n-interpolation.ts';
import { cacheLookups } from './i18n-lookup-cache.ts';
import { Trans } from './i18n-trans.ts';
import { PSEUDO_LOCALE, pseudoLocalizeResources } from './pseudo-locale.ts';

const EN = {
  greeting: 'Hello',
  menu: { open: 'Open menu', items: ['One', 'Two'], size: 3 },
  empty: '',
  farewell: 'Goodbye',
  welcome: 'Hello {{name}}',
  spaced: 'Hello {{ name }} and {{other}}',
  raw: 'Hello {{- name}}',
  deep: 'By {{author.name}}',
  key_type: '{{type, capitalize}} key',
  price: '{{value, number(minimumFractionDigits: 2)}} HIVE',
  scope: '{{lng}} {{ns}}',
  votes: 'Votes: {{total}}',
  comments_one: '{{count}} comment',
  comments_other: '{{count}} comments',
  place_ordinal_one: '{{count}}st',
  place_ordinal_two: '{{count}}nd',
  place_ordinal_other: '{{count}}th',
  friend: 'A friend',
  friend_male: 'A boyfriend',
  nested: 'Say: $t(greeting)',
  nested_value: 'Say: $t(welcome, {"name": "{{name}}"})',
  authored_by: 'by <author>{{author}}</author>'
};
const PL = {
  greeting: 'Cześć',
  menu: { open: 'Otwórz menu', items: ['Jeden', 'Dwa'], size: 3 },
  empty: '',
  welcome: 'Cześć {{name}}',
  key_type: 'klucz {{type, capitalize}}',
  price: '{{value, number(minimumFractionDigits: 2)}} HIVE',
  comments_one: '{{count}} komentarz',
  comments_few: '{{count}} komentarze',
  comments_many: '{{count}} komentarzy',
  nested: 'Powiedz: $t(greeting)',
  authored_by: 'autor: <author>{{author}}</author>'
};
const LANGUAGES = ['en', 'pl', PSEUDO_LOCALE];

const resources = () =>
  structuredClone({
    en: { common: EN, shared: { close: 'Close', greeting: 'Hello from shared' } },
    pl: { common: PL, shared: { close: 'Zamknij' } },
    [PSEUDO_LOCALE]: { common: pseudoLocalizeResources(EN) }
  }) as InitOptions['resources'];

/** An instance set up as the apps set theirs up. */
async function createI18n({
  cached,
  options
}: {
  cached: boolean;
  options?: (instance: i18n) => InitOptions;
}) {
  const instance = createInstance();
  await instance.init({
    lng: 'en',
    fallbackLng: 'en',
    supportedLngs: LANGUAGES,
    ns: ['common', 'shared'],
    defaultNS: 'common',
    fallbackNS: 'common',
    resources: resources(),
    interpolation: I18N_INTERPOLATION,
    ...options?.(instance)
  });
  addI18nFormatters(instance);
  if (cached) cacheLookups(instance);
  return instance;
}

type Call = [key: unknown, ...rest: unknown[]];

const CALLS: Record<string, Call[]> = {
  'plain keys': [
    ['greeting'],
    ['menu.open'],
    ['empty'],
    ['greeting', {}],
    ['greeting', undefined],
    ['greeting', null]
  ],
  'values the text does not name': [['greeting', { name: 'alice' }]],
  interpolation: [
    ['welcome', { name: 'alice' }],
    ['welcome', { name: 'bob' }],
    ['welcome', { name: 7 }],
    ['welcome', { name: null }],
    ['welcome', { name: undefined }],
    ['welcome', { name: '$& $1 <b>&amp;' }],
    ['welcome', { name: '{{other}}', other: 'x' }],
    ['welcome', { name: '$t(greeting)' }],
    ['welcome'],
    ['welcome', {}],
    ['spaced', { name: 'alice', other: 'bob' }],
    ['raw', { name: '<b>' }],
    ['deep', { author: { name: 'alice' } }],
    ['scope']
  ],
  formatters: [
    ['key_type', { type: 'active' }],
    ['price', { value: 1234.5 }],
    ['price', { value: 1234.5, formatParams: { value: { minimumFractionDigits: 3 } } }],
    ['price', { value: 1234.5, locale: 'de' }]
  ],
  plurals: [
    ['comments', { count: 1 }],
    ['comments', { count: 3 }],
    ['comments', { count: 5 }],
    ['comments', { count: 0 }],
    ['place', { count: 2, ordinal: true }]
  ],
  context: [
    ['friend', { context: 'male' }],
    ['friend', { context: 'other' }],
    ['friend', { context: undefined }]
  ],
  nesting: [['nested'], ['nested', {}], ['nested_value', { name: 'alice' }]],
  'default values': [
    ['greeting', 'Default'],
    ['nowhere', 'Default'],
    ['nowhere', { defaultValue: 'Default {{name}}', name: 'alice' }],
    ['nowhere', 'Default {{name}}', { name: 'alice' }],
    ['welcome', undefined, { name: 'alice' }],
    ['nowhere', { defaultValue_other: 'Many', count: 2 }]
  ],
  'missing keys and fallbacks': [
    ['nowhere'],
    ['menu.nowhere'],
    ['farewell'],
    ['votes', { total: 2 }],
    [''],
    [undefined],
    ['menu.items.0.x']
  ],
  'arrays of keys': [[['nowhere', 'greeting']], [['greeting', 'farewell']]],
  'objects and arrays': [
    ['menu'],
    ['menu', { returnObjects: true }],
    ['menu.items', { joinArrays: ', ' }],
    ['menu.size']
  ],
  'options that move the lookup': [
    ['greeting', { lng: 'pl' }],
    ['greeting', { lngs: ['pl', 'en'] }],
    ['close', { ns: 'shared' }],
    ['greeting', { ns: ['shared', 'common'] }],
    ['open', { keyPrefix: 'menu' }],
    ['shared:close'],
    ['menu/open', { keySeparator: '/' }]
  ],
  'options that change the result': [
    ['welcome', { replace: { name: 'alice' } }],
    ['welcome', { name: 'alice', skipInterpolation: true }],
    ['welcome', { name: 'alice', returnDetails: true }],
    ['welcome', { name: '<b>', interpolation: { escapeValue: true } }],
    ['greeting', { postProcess: 'unknown' }]
  ]
};

const FIXED_T_ARGS: Parameters<i18n['getFixedT']>[] = [
  [null, 'common'],
  ['pl', 'common'],
  ['en', 'shared'],
  ['pl', 'shared'],
  ['nl', 'common'],
  [['pl', 'en'], 'common'],
  [null, ['shared', 'common']],
  ['cimode', 'common'],
  [null, 'common', 'menu']
];

describe('cacheLookups', () => {
  for (const [name, calls] of Object.entries(CALLS)) {
    it(`gives i18next's own result for ${name}`, async () => {
      const cached = await createI18n({ cached: true });
      const uncached = await createI18n({ cached: false });
      for (const language of LANGUAGES) {
        await Promise.all([cached.changeLanguage(language), uncached.changeLanguage(language)]);
        for (const args of FIXED_T_ARGS) {
          const cachedT: (...call: Call) => unknown = cached.getFixedT(...args) as never;
          const uncachedT: (...call: Call) => unknown = uncached.getFixedT(...args) as never;
          for (const call of calls) {
            const label = `${language} ${JSON.stringify(args)} ${JSON.stringify(call)}`;
            const expected = uncachedT(...structuredClone(call));
            assert.deepEqual(cachedT(...structuredClone(call)), expected, `first: ${label}`);
            assert.deepEqual(cachedT(...structuredClone(call)), expected, `repeated: ${label}`);
          }
        }
      }
    });
  }

  it('reads a repeated text from the resources once, with and without values', async () => {
    let reads = 0;
    const counted = (text: string) => ({
      enumerable: true,
      get: () => {
        reads += 1;
        return text;
      }
    });
    const common = Object.defineProperties(
      {},
      { greeting: counted('Hello'), welcome: counted('Hello {{name}}') }
    );
    const instance = await createI18n({ cached: true, options: () => ({ resources: { en: { common } } }) });
    const render = (name: string) => {
      const t = instance.getFixedT(null, 'common');
      return [t('greeting'), t('welcome', { name })];
    };
    assert.deepEqual(render('alice'), ['Hello', 'Hello alice']);
    const firstReads = reads;
    assert.ok(firstReads > 0);
    assert.deepEqual(render('bob'), ['Hello', 'Hello bob']);
    assert.equal(reads, firstReads);
  });

  it('follows the language of each call, for a t made before the change too', async () => {
    const instance = await createI18n({ cached: true });
    const shared = instance.getFixedT(null, 'common');
    const polish = instance.getFixedT('pl', 'common');
    for (let request = 0; request < 3; request++) {
      await instance.changeLanguage('en');
      assert.equal(shared('greeting'), 'Hello');
      assert.equal(polish('greeting'), 'Cześć');
      await instance.changeLanguage('pl');
      assert.equal(shared('greeting'), 'Cześć');
      assert.equal(shared('welcome', { name: 'alice' }), 'Cześć alice');
    }
  });

  it('serves renders of two languages interleaved, through the hook and Trans', async () => {
    const instance = await createI18n({ cached: true });
    function Page({ user }: { user: string }) {
      const { t } = useTranslation('common');
      const byline = createElement(Trans, {
        t,
        i18nKey: 'authored_by',
        values: { author: user },
        components: { author: createElement('b') }
      });
      return createElement('p', null, t('greeting'), ' ', t('welcome', { name: user }), ' ', byline);
    }
    const render = async (language: string, user: string) => {
      await instance.changeLanguage(language);
      return renderToStaticMarkup(
        createElement(I18nextProvider, { i18n: instance }, createElement(Page, { user }))
      );
    };
    for (let request = 0; request < 3; request++) {
      assert.equal(await render('en', 'alice'), '<p>Hello Hello alice by <b>alice</b></p>');
      assert.equal(await render('pl', 'bob'), '<p>Cześć Cześć bob autor: <b>bob</b></p>');
    }
  });

  it('finds a key once its text is loaded, and drops a text that is changed or removed', async () => {
    const instance = await createI18n({ cached: true });
    const t: TFunction = instance.getFixedT(null, 'common');
    assert.equal(t('late'), 'late');
    instance.addResource('en', 'common', 'late', 'Loaded');
    assert.equal(t('late'), 'Loaded');
    instance.addResourceBundle('en', 'common', { late: 'Loaded again' }, true, true);
    assert.equal(t('late'), 'Loaded again');
    instance.removeResourceBundle('en', 'common');
    assert.equal(t('late'), 'late');
  });

  it('answers from the new store after a second init', async () => {
    const instance = await createI18n({ cached: true });
    const t = instance.getFixedT('en', 'common');
    assert.equal(t('greeting'), 'Hello');
    await instance.init({ lng: 'en', ns: 'common', resources: { en: { common: { greeting: 'Hi' } } } });
    assert.equal(t('greeting'), 'Hi');
    instance.addResource('en', 'common', 'greeting', 'Hey');
    assert.equal(t('greeting'), 'Hey');
  });

  it('reports a fallback and a missing key once, and no key the language has', async () => {
    const reports: I18nFallback[] = [];
    const instance = await createI18n({
      cached: true,
      options: (created) => ({ lng: 'pl', ...reportFallbacks(created, (fallback) => reports.push(fallback)) })
    });
    const t = instance.getFixedT('pl', 'common');
    for (let render = 0; render < 3; render++) {
      assert.equal(t('greeting'), 'Cześć');
      assert.equal(t('farewell'), 'Goodbye');
      assert.equal(t('nowhere'), 'nowhere');
    }
    assert.deepEqual(reports, [
      { language: 'pl', namespace: 'common', key: 'farewell' },
      { language: 'pl', namespace: 'common', key: 'nowhere' }
    ]);
  });
});
