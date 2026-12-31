/**
 * What a `t()` call costs with and without `cacheLookups`, on the blog's own texts:
 *
 *   node packages/ui/lib/i18n-lookup-cache.bench.ts
 *
 * Prints the median nanoseconds per call over ROUNDS rounds, the two instances taking turns. It
 * checks nothing: timings depend on the host and its load.
 */
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { createInstance, type i18n, type TFunction } from 'i18next';
import { addI18nFormatters, I18N_INTERPOLATION } from './i18n-interpolation.ts';
import { cacheLookups } from './i18n-lookup-cache.ts';

const ROUNDS = 31;
const CALLS_PER_ROUND = 20_000;
const NAMESPACE = 'common_blog';
const PLAIN_KEY = 'post_content.footer.reply';
const VALUE_KEY = 'global.profile_picture_of';
const PLURAL_KEY = 'post_content.footer.votes_count';

const readTexts = (language: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../../../apps/blog/locales/${language}/${NAMESPACE}.json`, import.meta.url), 'utf8')
  );

async function createI18n(cached: boolean): Promise<i18n> {
  const instance = createInstance();
  await instance.init({
    lng: 'pl',
    fallbackLng: 'en',
    supportedLngs: ['en', 'pl'],
    ns: NAMESPACE,
    defaultNS: NAMESPACE,
    fallbackNS: NAMESPACE,
    interpolation: I18N_INTERPOLATION
  });
  for (const language of ['en', 'pl']) instance.addResourceBundle(language, NAMESPACE, readTexts(language));
  addI18nFormatters(instance);
  if (cached) cacheLookups(instance);
  return instance;
}

type Call = (instance: i18n, t: TFunction, index: number) => unknown;

/**
 * The calls of a comment in a post page, whose server render makes about a thousand: most without
 * options, some with values, a few plurals. `useTranslation` also makes a `t` on every render.
 */
const SCENARIOS: { scenario: string; call: Call }[] = [
  { scenario: 'plain key', call: (_instance, t) => t(PLAIN_KEY) },
  {
    scenario: 'value in the text',
    call: (_instance, t, index) => t(VALUE_KEY, { username: `user${index}` })
  },
  { scenario: 'plural (not cached)', call: (_instance, t, index) => t(PLURAL_KEY, { count: index }) },
  {
    scenario: 'getFixedT and a plain key',
    call: (instance) => instance.getFixedT(null, NAMESPACE)(PLAIN_KEY)
  }
];

const median = (values: number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

function nanosecondsPerCall(instance: i18n, call: Call): number {
  const t = instance.getFixedT(null, NAMESPACE);
  const start = process.hrtime.bigint();
  for (let index = 0; index < CALLS_PER_ROUND; index++) call(instance, t, index);
  return Number(process.hrtime.bigint() - start) / CALLS_PER_ROUND;
}

const uncached = await createI18n(false);
const cached = await createI18n(true);
const results = SCENARIOS.map(({ scenario, call }) => {
  const rounds = Array.from({ length: ROUNDS }, () => ({
    before: nanosecondsPerCall(uncached, call),
    after: nanosecondsPerCall(cached, call)
  }));
  const before = median(rounds.map((round) => round.before));
  const after = median(rounds.map((round) => round.after));
  return {
    scenario,
    'i18next ns': Math.round(before),
    'cached ns': Math.round(after),
    ratio: +(before / after).toFixed(1)
  };
});
process.stdout.write(`${inspect(results, { compact: 3, breakLength: 140 })}\n`);
