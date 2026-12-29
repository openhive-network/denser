import { afterEach, describe, it } from 'mocha';
import { expect } from 'chai';
import { TransportError, type ApiTransport } from '@hiveio/healthchecker-component/engine';
import {
  apiSetsEnvFromProcess,
  apiSetsOfApp,
  resolveApiSetsConfig,
  resolveServerApiSetsConfig,
  SELECTABLE_API_NODES
} from '@ui/config/api-sets';
import { createApiSetRouting } from './call-routing';
import { createApiSetEngine } from './definitions';
import { createEngineView } from './engine-view';
import { probeAnswerOf } from './probe-answers';
import { nodeReason } from './reasons';
import { bootstrapOf, provideApiSetView } from './router';

const FYP_URL = 'https://api.syncad.com/haf-fyp-api';
const FYP_PROBE_PATH = '/v1/fyp/feed/hive.blog?page=1&page-size=1';

/** A transport on which the For You URL serves the feed and every other node fails as CORS-less 404s do in a browser. */
const recordingTransport = (requests: string[]): ApiTransport => ({
  jsonRpc: async (node, method) => {
    requests.push(`${node} ${method}`);
    throw new TransportError(`${node}: network error`);
  },
  restGet: async (node, path) => {
    requests.push(`${node}${path}`);
    if (node === FYP_URL && path === FYP_PROBE_PATH) return { status: 200, body: [] };
    throw new TransportError(`${node}: network error`);
  }
});

describe('the For You API set', () => {
  it('asks only its For You URL, so the API nodes are unsupported, not down, and its calls go to the URL', async () => {
    const config = resolveApiSetsConfig({ fypApiUrl: FYP_URL }, ['fyp']);
    expect(config.nodes).to.include.members([FYP_URL, ...SELECTABLE_API_NODES]);
    const requests: string[] = [];
    const engine = createApiSetEngine(config, { transport: recordingTransport(requests) });

    await engine.refresh();

    expect(requests).to.deep.equal([`${FYP_URL}${FYP_PROBE_PATH}`]);
    const states = Object.fromEntries(
      engine.rankings('fyp').map(({ node, state, reason }) => [node, { state, reason }])
    );
    expect(states[FYP_URL]).to.deep.equal({ state: 'eligible', reason: undefined });
    for (const node of SELECTABLE_API_NODES) {
      expect(states[node], node).to.deep.equal({ state: 'unsupported', reason: nodeReason('not_fyp_url') });
    }
    expect(engine.bestNode('fyp')).to.equal(FYP_URL);
    expect(engine.fallbackOrder('fyp')).to.deep.equal([FYP_URL]);
  });
});

/** The server engine's probes against nodes answered by a stubbed `fetch`, as the component's transport sends them. */

const NO_LITE_NODE = 'https://api.hive.blog';
const LITE_NODE = 'https://api.syncad.com';

const UNMAPPED_ENDPOINT = {
  error: {
    code: -32603,
    error: 'Unable to map request to endpoint.',
    message: 'Unable to map request to endpoint.'
  },
  id: 1,
  jsonrpc: '2.0'
};

const LITE_INFO = { apps: { posts: 'lite_posts' }, methods: ['get_post', 'get_ranked_posts'] };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** `NO_LITE_NODE` routes no `lite.*` (HTTP 404, as hive's router answers); both serve core. */
const answer = (node: string, method: string): Response => {
  if (method === 'lite.get_info') {
    return node === NO_LITE_NODE ? json(UNMAPPED_ENDPOINT, 404) : json({ jsonrpc: '2.0', id: 1, result: LITE_INFO });
  }
  return json({ jsonrpc: '2.0', id: 1, result: { head_block_number: 1 } });
};

const stubFetch = () => {
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const node = String(input).replace(/\/+$/, '');
    const { method } = JSON.parse(String(init.body));
    return answer(node, method);
  }) as typeof fetch;
};

describe('the API set engine probing lite', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('finds a node answering lite.get_info with 404 "Unable to map request to endpoint." unsupported, not down', async () => {
    stubFetch();
    const config = resolveApiSetsConfig({ apiEndpoint: NO_LITE_NODE, allowedNodes: `${NO_LITE_NODE} ${LITE_NODE}` }, [
      'core',
      'lite'
    ]);
    const engine = createApiSetEngine(config);
    await engine.refresh();

    const states = Object.fromEntries(engine.rankings('lite').map(({ node, state }) => [node, state]));
    expect(states[NO_LITE_NODE]).to.equal('unsupported');
    expect(states[LITE_NODE]).to.not.be.oneOf(['unsupported', 'down']);
    expect(probeAnswerOf('lite', NO_LITE_NODE, 60_000)).to.deep.equal({ answer: null });

    const view = createEngineView(engine, config);
    expect(view.nodesFor('lite')[0]).to.equal(LITE_NODE);
    expect(view.nodesFor('lite')).to.not.include(NO_LITE_NODE);
    expect(view.nodesFor('core')[0]).to.equal(NO_LITE_NODE);
  });

  it('records a lite probe that timed out as failed, not as an answer "not lite", and the node as down', async () => {
    stubFetch();
    const answering = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
      const node = String(input).replace(/\/+$/, '');
      if (node !== LITE_NODE || JSON.parse(String(init.body)).method !== 'lite.get_info') return answering(input, init);
      // A stalled node: no answer until the engine's probe timeout aborts the request.
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    }) as typeof fetch;
    const config = resolveApiSetsConfig({ apiEndpoint: LITE_NODE, allowedNodes: `${LITE_NODE} ${NO_LITE_NODE}` }, [
      'core',
      'lite'
    ]);
    const engine = createApiSetEngine(config, { timing: { probeTimeoutMs: 20 } });
    await engine.refresh();

    const states = Object.fromEntries(engine.rankings('lite').map(({ node, state }) => [node, state]));
    expect(states[LITE_NODE]).to.equal('down');
    expect(probeAnswerOf('lite', LITE_NODE, 60_000)).to.deep.equal({ failed: true });
    expect(probeAnswerOf('lite', NO_LITE_NODE, 60_000)).to.deep.equal({ answer: null });
  });

  it('routes lite to every preferred node before any probe or call, its default first', () => {
    const config = resolveApiSetsConfig({ apiEndpoint: NO_LITE_NODE, allowedNodes: `${NO_LITE_NODE} ${LITE_NODE}` }, [
      'core',
      'lite'
    ]);
    const engine = createApiSetEngine(config);
    engine.report('core', NO_LITE_NODE, { ok: true });

    const view = createEngineView(engine, config);
    expect(view.nodesFor('lite')).to.deep.equal([NO_LITE_NODE, LITE_NODE]);
  });

  it('gives the wallet a lite route of its lite preference alone before any probe or call', () => {
    const config = resolveApiSetsConfig(
      {
        apiEndpoint: NO_LITE_NODE,
        allowedNodes: `${NO_LITE_NODE} https://api.openhive.network ${LITE_NODE}`,
        setPreferences: `lite=${LITE_NODE}`
      },
      apiSetsOfApp('wallet')
    );
    const engine = createApiSetEngine(config);

    const bootstrap = bootstrapOf(createEngineView(engine, config));
    expect(bootstrap.routes.lite).to.deep.equal([LITE_NODE]);
    expect(bootstrap.routes.core?.[0]).to.equal(NO_LITE_NODE);
  });

  it('keeps the wallet asking its only lite node before any probe when no lite preference names it', () => {
    const config = resolveApiSetsConfig(
      { apiEndpoint: NO_LITE_NODE, allowedNodes: `${NO_LITE_NODE} ${LITE_NODE}` },
      apiSetsOfApp('wallet')
    );
    const engine = createApiSetEngine(config);

    expect(createEngineView(engine, config).nodesFor('lite')).to.include(LITE_NODE);
  });

  it('neither routes nor probes lite with lite accounts off, for the blog and the wallet', async () => {
    const requests: string[] = [];
    for (const app of ['blog', 'wallet']) {
      const env = { REACT_APP_API_ENDPOINT: LITE_NODE, REACT_APP_LITE_ENABLED: 'no' };
      const config = resolveServerApiSetsConfig(apiSetsEnvFromProcess(env), apiSetsOfApp(app));
      expect(config.sets, app).to.not.include('lite');
      expect(config.sets, app).to.include.members(['core', 'bridge']);

      const engine = createApiSetEngine(config, { transport: recordingTransport(requests) });
      await engine.refresh();
    }
    expect(requests.filter((request) => request.endsWith(' lite.get_info'))).to.deep.equal([]);
    expect(requests.some((request) => request.endsWith(' database_api.get_dynamic_global_properties'))).to.equal(true);
  });
});

describe("the wallet's hivemind REST reads", () => {
  const OPENHIVE = 'https://api.openhive.network';
  const CONFIGURED = [NO_LITE_NODE, OPENHIVE, LITE_NODE];
  const ACCOUNT_OPERATIONS = ['hivemind-api', 'accountsOperations'];

  afterEach(() => provideApiSetView(undefined));

  const walletRouting = (hivemindRestNodes?: string) => {
    const config = resolveApiSetsConfig(
      { apiEndpoint: LITE_NODE, allowedNodes: `${NO_LITE_NODE} ${OPENHIVE}`, hivemindRestNodes },
      apiSetsOfApp('wallet')
    );
    const engine = createApiSetEngine(config);
    provideApiSetView(() => createEngineView(engine, config));
    const nodesOfCall = async () =>
      (await createApiSetRouting().routeCall('restApi', ACCOUNT_OPERATIONS, CONFIGURED))?.nodes;
    return { config, engine, nodesOfCall };
  };

  it('go to the hivemind REST nodes, then to the configured ones', async () => {
    const { config, nodesOfCall } = walletRouting(OPENHIVE);
    expect(config.sets).to.include('hivemind-rest');
    expect(await nodesOfCall()).to.deep.equal([OPENHIVE, NO_LITE_NODE, LITE_NODE]);
  });

  it("go to the node the user chose for hivemind REST, over the set's own", async () => {
    const { engine, nodesOfCall } = walletRouting(LITE_NODE);
    engine.report('hivemind-rest', NO_LITE_NODE, { ok: true });
    expect(engine.select('hivemind-rest', NO_LITE_NODE)).to.equal(true);
    expect((await nodesOfCall())?.[0]).to.equal(NO_LITE_NODE);
  });

  it("go where bridge's calls do while no hivemind REST node is configured", async () => {
    const { config, engine, nodesOfCall } = walletRouting();
    expect(config.sets).to.not.include('hivemind-rest');
    expect((await nodesOfCall())?.[0]).to.equal(LITE_NODE);

    engine.report('bridge', OPENHIVE, { ok: true });
    expect(engine.select('bridge', OPENHIVE)).to.equal(true);
    expect((await nodesOfCall())?.[0]).to.equal(OPENHIVE);
  });
});

describe('the hivemind REST probe', () => {
  const NEW_HIVEMIND = 'https://api.syncad.com';
  const OLD_HIVEMIND = 'https://api.hive.blog';
  const FAILING = 'https://hive.roelandp.nl';
  const PROBE_PATH = '/hivemind-api/posts?sort=trending&limit=1&votes=none';
  const NO_FUNCTION = { code: 'PGRST202', message: 'Could not find the function hivemind_endpoints.home(sort)' };
  const realFetch = globalThis.fetch;
  const probed: string[] = [];

  afterEach(() => {
    globalThis.fetch = realFetch;
    provideApiSetView(undefined);
    probed.length = 0;
  });

  /** Every node routes the root and account operations; only `NEW_HIVEMIND` serves post lists, `FAILING` answers 500. */
  const stubHivemindNodes = () => {
    globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
      if (init.method === 'POST') return json({ jsonrpc: '2.0', id: 1, result: { head_block_number: 1 } });
      const url = new URL(String(input));
      const node = url.origin;
      const path = `${url.pathname}${url.search}`;
      if (!url.pathname.startsWith('/hivemind-api/')) return json({});
      probed.push(`${node}${path}`);
      if (node === FAILING) return json({ message: 'Internal Server Error' }, 500);
      if (url.pathname === '/hivemind-api/' || url.pathname.endsWith('/operations')) return json({});
      return node === NEW_HIVEMIND ? json([]) : json(NO_FUNCTION, 404);
    }) as typeof fetch;
  };

  const probedEngine = async () => {
    stubHivemindNodes();
    const config = resolveApiSetsConfig(
      { apiEndpoint: NEW_HIVEMIND, allowedNodes: `${OLD_HIVEMIND} ${FAILING}`, hivemindRestNodes: NEW_HIVEMIND },
      apiSetsOfApp('blog')
    );
    const engine = createApiSetEngine(config);
    await engine.refresh();
    return { config, engine };
  };

  it('asks a post list, so a node without one is unsupported and one answering 5xx down', async () => {
    const { engine } = await probedEngine();

    expect(probed).to.include.members([NEW_HIVEMIND, OLD_HIVEMIND, FAILING].map((node) => `${node}${PROBE_PATH}`));
    const states = Object.fromEntries(engine.rankings('hivemind-rest').map(({ node, state }) => [node, state]));
    expect(states[NEW_HIVEMIND]).to.equal('eligible');
    expect(states[OLD_HIVEMIND]).to.equal('unsupported');
    expect(states[FAILING]).to.equal('down');
    expect(engine.fallbackOrder('hivemind-rest')).to.deep.equal([NEW_HIVEMIND]);
  });

  it("keeps the server's failover of every set on the configured nodes, a catalog-only node reported serving included", async () => {
    stubHivemindNodes();
    const config = resolveServerApiSetsConfig(
      { apiEndpoint: NEW_HIVEMIND, allowedNodes: `${OLD_HIVEMIND} ${FAILING}`, hivemindRestNodes: NEW_HIVEMIND },
      apiSetsOfApp('blog')
    );
    const configured = [NEW_HIVEMIND, OLD_HIVEMIND, FAILING];
    const engine = createApiSetEngine(config);
    await engine.refresh();
    const catalogOnly = SELECTABLE_API_NODES.filter((node) => !configured.includes(node));
    for (const setId of config.sets) {
      for (const node of catalogOnly) expect(engine.report(setId, node, { ok: true, latencyMs: 1 })).to.equal(false);
    }

    expect(config.nodes).to.have.members(configured);
    expect(probed.map((url) => new URL(url).origin)).to.not.include.members(catalogOnly);
    const view = createEngineView(engine, config);
    for (const setId of config.sets) {
      expect(view.nodesFor(setId).filter((node) => !config.nodes.includes(node)), setId).to.deep.equal([]);
    }
    provideApiSetView(() => view);
    const route = await createApiSetRouting().routeCall('restApi', ['hivemind-api', 'rankedPosts'], [NEW_HIVEMIND]);
    expect(route?.nodes).to.deep.equal([NEW_HIVEMIND]);
  });
});
