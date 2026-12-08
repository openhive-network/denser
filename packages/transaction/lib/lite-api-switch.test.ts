import { after, afterEach, before, beforeEach, describe, it } from 'mocha';
import { expect } from 'chai';
import { getHiveChainService } from './hive-chain-service';
import {
  getLiteNode,
  getLiteProfile,
  getPostsNamespace,
  peekLiteApiInfo,
  readLiteNotifications,
  readLiteSocial,
  readPosts,
  seedLiteApiInfo
} from './lite-api';

const SETTING = 'REACT_APP_LITE_ENABLED';
/** An API node no other case asked, so no answer of it is cached yet. */
const API_NODE = 'https://lite-switch.example';

const LITE_INFO = {
  version: '1.0',
  modes: ['compat', 'native'],
  render_base: 'https://hive.blog',
  apps: { posts: 'lite_posts', social: 'lite_social' },
  methods: ['get_discussion', 'get_post', 'get_ranked_posts', 'get_account_posts', 'get_profile', 'account_notifications']
};

/** A `fetch` under which every node serves `lite.*`, recording the JSON-RPC methods asked. */
const liteAwareFetch = (methods: string[]): typeof fetch =>
  (async (_input: unknown, init?: { body?: unknown }) => {
    const request: unknown = JSON.parse(String(init?.body ?? '{}'));
    const method = typeof request === 'object' && request !== null ? Reflect.get(request, 'method') : undefined;
    const id = typeof request === 'object' && request !== null ? Reflect.get(request, 'id') : undefined;
    methods.push(String(method));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: LITE_INFO }), { status: 200 });
  }) as typeof fetch;

describe('lite accounts switched off (REACT_APP_LITE_ENABLED)', () => {
  const realFetch = globalThis.fetch;
  const saved = process.env[SETTING];
  const savedGetApiEndpoints = getHiveChainService().getApiEndpoints;
  let methods: string[];

  before(() => {
    getHiveChainService().getApiEndpoints = () => ({
      chainId: 'beeab0de',
      apiEndpoint: API_NODE,
      restApiEndpoint: API_NODE,
      apiTimeout: 2_000,
      aiEndpoint: `${API_NODE}/hivesense-api`
    });
  });

  after(() => {
    getHiveChainService().getApiEndpoints = savedGetApiEndpoints;
  });

  beforeEach(() => {
    methods = [];
    globalThis.fetch = liteAwareFetch(methods);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    if (saved === undefined) delete process.env[SETTING];
    else process.env[SETTING] = saved;
  });

  it('reads posts through bridge and asks no node anything, though every node serves lite.*', async () => {
    for (const value of ['no', 'false', 'OFF', ' 0 ']) {
      process.env[SETTING] = value;
      seedLiteApiInfo(API_NODE, LITE_INFO);
      const liteReads: unknown[] = [];

      expect(await getPostsNamespace(), value).to.equal('bridge');
      expect(await getLiteNode(), value).to.equal(null);
      expect(peekLiteApiInfo(), value).to.equal(null);
      expect(
        await readPosts(
          async (_api, lite) => {
            liteReads.push(lite);
            return 'lite';
          },
          async () => 'stock'
        ),
        value
      ).to.equal('stock');
      expect(await getLiteProfile('did:lite:alice'), value).to.equal(null);
      expect(await readLiteSocial(async () => 'lite'), value).to.equal(null);
      expect(await readLiteNotifications(async () => 'lite', async () => 'stock'), value).to.equal('stock');
      expect(liteReads, value).to.deep.equal([]);
    }
    expect(methods).to.deep.equal([]);
  });

  it('reads posts through lite.* of a lite-aware node when the setting is unset', async () => {
    delete process.env[SETTING];

    expect(await getPostsNamespace()).to.equal('lite');
    expect(methods).to.include('lite.get_info');
  });
});
