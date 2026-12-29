import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createInstance, type TFunction } from 'i18next';
import { I18N_INTERPOLATION } from './i18n-interpolation.ts';
import { apiSetsOfApp, resolveApiSetsConfig, SELECTABLE_API_NODES } from '../config/api-sets.ts';

// The apps' path aliases and extensionless imports, for node's type stripping.
const ALIAS_ROOTS: Record<string, URL> = {
  '@ui/': new URL('../', import.meta.url),
  '@transaction/': new URL('../../transaction/', import.meta.url)
};
const LOGGER_STUB = new URL('../../transaction/lib/__test-stubs__/ui-logging.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    // The pino logger does not load under node's type stripping.
    if (specifier === '@ui/lib/logging' || specifier === './logging') return nextResolve(LOGGER_STUB, context);
    const alias = Object.keys(ALIAS_ROOTS).find((prefix) => specifier.startsWith(prefix));
    if (alias) return nextResolve(new URL(`${specifier.slice(alias.length)}.ts`, ALIAS_ROOTS[alias]).href, context);
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.endsWith('.ts')) {
      const file = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(file)) return nextResolve(file.href, context);
    }
    return nextResolve(specifier, context);
  }
});
const { translateNodeReason, withTranslatedReasons } = await import('./api-sets-reasons.ts');
const { NODE_REASON_CODES, nodeReason } = await import('../../transaction/lib/api-sets/reasons.ts');
const { createApiSetEngine } = await import('../../transaction/lib/api-sets/definitions.ts');
const { createEngineView } = await import('../../transaction/lib/api-sets/engine-view.ts');

const APPS = ['blog', 'wallet'] as const;
type TApp = (typeof APPS)[number];

const localesOf = (app: TApp) =>
  readdirSync(new URL(`../../../apps/${app}/locales/`, import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

async function appT(app: TApp, lng: string): Promise<TFunction> {
  const ns = `common_${app}`;
  const file = new URL(`../../../apps/${app}/locales/${lng}/${ns}.json`, import.meta.url);
  const instance = createInstance();
  await instance.init({
    lng,
    ns,
    defaultNS: ns,
    resources: { [lng]: { [ns]: JSON.parse(readFileSync(file, 'utf8')) } },
    interpolation: I18N_INTERPOLATION
  });
  return instance.t;
}

const [NODE, NO_API, NOT_FOUND, NO_BACKEND, SILENT] = SELECTABLE_API_NODES;
const FYP_URL = 'https://api.syncad.com/haf-fyp-api';
const NODE_TEXT = 'Api not found: the node says so';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Nodes failing in every way a probe tells apart; `NO_BACKEND` serves core alone, any other node every API. */
const answerOf = (url: string, body: string): Response => {
  const isCall = (method: string) => body.includes(`"${method}`);
  if (url.startsWith(SILENT)) throw new TypeError('no answer');
  if (url.startsWith(NO_API)) return json({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: NODE_TEXT } });
  if (url.startsWith(NOT_FOUND)) return new Response('nothing here', { status: 404 });
  if (url.startsWith(NO_BACKEND) && !isCall('database_api')) return json({}, 503);
  return json(body ? { jsonrpc: '2.0', id: 1, result: {} } : []);
};

/** The app's engine after enough rounds for a node without a backend to count as unsupported. */
async function probedEngine(app: TApp) {
  globalThis.fetch = async (input, init) => answerOf(String(input), String(init?.body ?? ''));
  const env = { apiEndpoint: NODE, allowedNodes: NODE, hivemindRestNodes: NODE, fypApiUrl: FYP_URL };
  // The For You URL is a node of every set of the blog; the wallet, which routes no For You set, lists it for hafah.
  const config = resolveApiSetsConfig(
    app === 'wallet' ? { ...env, setPreferences: `hafah=${FYP_URL}` } : env,
    apiSetsOfApp(app)
  );
  let time = Date.UTC(2026, 0, 1);
  const engine = createApiSetEngine(config, { now: () => time });
  for (let round = 0; round < 8; round += 1) {
    await engine.refresh();
    time += 60_000;
  }
  return { engine, config };
}

/** A path with an HTTP status holds no words to translate. */
const isLanguageNeutral = (reason: string) => /^\S+: HTTP \d+$/.test(reason);

describe('the reasons /healthchecker shows', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  for (const app of APPS) {
    it(`are translated for every unsupported node of every set, except a node's own text (${app}, pl)`, async () => {
      const { engine } = await probedEngine(app);
      const [t, english] = [await appT(app, 'pl'), await appT(app, 'en')];
      const seen = new Set<string>();
      for (const { id } of engine.sets()) {
        const unsupported = engine.rankings(id).filter(({ state }) => state === 'unsupported');
        assert.ok(unsupported.length > 0, id);
        for (const { node, reason = '' } of unsupported) {
          if (reason === NODE_TEXT || isLanguageNeutral(reason)) continue;
          const shown = translateNodeReason(t, 'pl', reason);
          assert.notEqual(shown, reason, `${id}: ${node}`);
          assert.notEqual(shown, translateNodeReason(english, 'en', reason), `${id}: ${node}`);
          seen.add(shown);
        }
      }
      const expected = ['adres URL innej rodziny API', 'HTTP 404: nie znaleziono metody'];
      for (const text of expected) assert.ok(seen.has(text), `${text} in ${[...seen].join(' | ')}`);
      assert.ok([...seen].some((text) => text.endsWith('HTTP 503, brak serwera obsługującego API')));
      assert.equal(seen.has('to nie jest adres URL API kanału Dla Ciebie'), app === 'blog');
    });

    it(`say in Polish when a silent node is probed again (${app})`, async () => {
      const { engine } = await probedEngine(app);
      const silent = engine.rankings('core').find(({ node }) => node === SILENT);
      assert.equal(silent?.state, 'down');
      assert.match(
        translateNodeReason(await appT(app, 'pl'), 'pl', silent?.reason ?? ''),
        /^nie udało się połączyć z węzłem; następne sprawdzenie nie wcześniej niż \d/
      );
    });

    for (const lng of localesOf(app)) {
      it(`have a text for every code in ${lng} (${app})`, async () => {
        const t = await appT(app, lng);
        const detail = '2026-01-01T00:00:00.000Z';
        for (const code of NODE_REASON_CODES) {
          const shown = translateNodeReason(t, lng, nodeReason(code, detail));
          assert.ok(shown && !/api_sets\.|denser:|\{\{/.test(shown), `${code} of ${lng} is ${shown}`);
        }
      });
    }
  }

  it("translate a real call's outcome and a failed health check", async () => {
    const { engine, config } = await probedEngine('blog');
    const t = await appT('blog', 'pl');
    createEngineView(engine, config).report('core', NODE, { ok: false, error: 'apiNotFound' });
    const reason = engine.rankings('core').find(({ node }) => node === NODE)?.reason ?? '';
    assert.equal(translateNodeReason(t, 'pl', reason), 'nie znaleziono API');
    assert.equal(
      translateNodeReason(t, 'pl', `Validator did not pass on api: "POST ${NODE}/": "Find accounts error"`),
      `nieoczekiwana odpowiedź podczas sprawdzania węzła: POST ${NODE}/`
    );
  });

  it("keep a node's own text as it came", async () => {
    assert.equal(translateNodeReason(await appT('blog', 'pl'), 'pl', NODE_TEXT), NODE_TEXT);
  });
});

describe('withTranslatedReasons', () => {
  it('translates the rankings alone, and still selects nodes and tells of changes', () => {
    const config = resolveApiSetsConfig({ apiEndpoint: NODE, allowedNodes: NODE }, ['core']);
    const engine = createApiSetEngine(config);
    const shown = withTranslatedReasons(engine, (reason) => `<${reason}>`);
    let changes = 0;
    const unsubscribe = shown.on('change', () => {
      changes += 1;
    });
    engine.report('core', NO_API, { ok: false, error: 'apiNotFound', message: NODE_TEXT });
    engine.report('core', NODE, { ok: true });

    assert.ok(changes > 0);
    const reasonOf = (from: typeof engine, wanted: string) =>
      from.rankings('core').find(({ node }) => node === wanted)?.reason;
    assert.equal(reasonOf(shown, NO_API), `<${NODE_TEXT}>`);
    assert.equal(reasonOf(engine, NO_API), NODE_TEXT);
    assert.equal(reasonOf(shown, NODE), undefined);
    assert.equal(shown.select('core', NODE), true);
    assert.equal(engine.selection('core'), NODE);
    unsubscribe();
  });
});
