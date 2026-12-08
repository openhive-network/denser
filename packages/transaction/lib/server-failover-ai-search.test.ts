import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it } from 'mocha';
import { expect } from 'chai';
import { logger } from '@ui/lib/logger';
import { getPostsByIds, searchPosts } from './hivesense-api';
import { getHiveChainService } from './hive-chain-service';
import { HEDGE_DELAY_MS } from './server-failover';

/**
 * The server's AI search (`searchPosts`) over real sockets, between three allowed API nodes: the
 * requests each node gets when the first one is slow or fails. The node health a case leaves
 * behind lasts for the process, so the case that needs a healthy first node runs first.
 */

const SEARCH_PATH = '/hivesense-api/posts/search';
const BY_IDS_PATH = '/hivesense-api/posts/by-ids';

interface IStubNode {
  url: string;
  /** Request paths, without their query. */
  requests: string[];
  status: number;
  delayMs: number;
}

const startStubNode = (): Promise<{ node: IStubNode; server: Server }> => {
  const node: IStubNode = { url: '', requests: [], status: 200, delayMs: 0 };
  const server = createServer((request, response) => {
    request.resume().on('end', () => {
      const path = (request.url ?? '/').split('?')[0];
      node.requests.push(path);
      const isSearch = path === SEARCH_PATH;
      setTimeout(
        () => {
          const status = isSearch ? node.status : 200;
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(JSON.stringify(status === 200 ? [] : { message: 'Service unavailable' }));
        },
        isSearch ? node.delayMs : 0
      );
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address: AddressInfo | string | null = server.address();
      if (typeof address === 'object' && address) node.url = `http://127.0.0.1:${address.port}`;
      resolve({ node, server });
    });
  });
};

describe('searchPosts failover', function () {
  this.timeout(15_000);

  let servers: Server[] = [];
  let nodes: IStubNode[] = [];
  let originalGetApiEndpoints: ReturnType<typeof getHiveChainService>['getApiEndpoints'];

  const search = () => searchPosts({ query: 'solar array', observer: 'hive.blog' });
  const readByIds = () => getPostsByIds({ posts: [{ author: 'alice', permlink: 'post' }], observer: 'hive.blog' });

  before(async () => {
    const started = await Promise.all([startStubNode(), startStubNode(), startStubNode()]);
    servers = started.map(({ server }) => server);
    nodes = started.map(({ node }) => node);
    process.env.REACT_APP_ALLOWED_HIVE_API_NODES = nodes.map(({ url }) => url).join(' ');
    originalGetApiEndpoints = getHiveChainService().getApiEndpoints;
    getHiveChainService().getApiEndpoints = () => ({
      chainId: 'beeab0de',
      apiEndpoint: nodes[0].url,
      restApiEndpoint: nodes[0].url,
      apiTimeout: 2_000,
      aiEndpoint: nodes[0].url
    });
  });

  after(async () => {
    delete process.env.REACT_APP_ALLOWED_HIVE_API_NODES;
    getHiveChainService().getApiEndpoints = originalGetApiEndpoints;
    await Promise.all(
      servers.map((server) => {
        server.closeAllConnections();
        return new Promise<void>((resolve) => server.close(() => resolve()));
      })
    );
  });

  beforeEach(() => {
    for (const node of nodes) {
      node.requests.length = 0;
      node.status = 200;
      node.delayMs = 0;
    }
    Object.defineProperty(logger, 'error', { configurable: true, value: () => undefined });
  });

  afterEach(() => {
    delete (logger as { error?: unknown }).error;
  });

  it('waits for a first node slower than the hedge delay without asking another, and keeps its hivesense-api for other reads', async () => {
    nodes[0].delayMs = HEDGE_DELAY_MS + 1_000;

    expect(await search()).to.deep.equal([]);
    expect(await readByIds()).to.deep.equal([]);

    expect(nodes[0].requests).to.deep.equal([SEARCH_PATH, BY_IDS_PATH]);
    expect(nodes[1].requests).to.deep.equal([]);
    expect(nodes[2].requests).to.deep.equal([]);
  });

  it('asks one more node at most when the first fails at once, and keeps its hivesense-api for other reads', async () => {
    nodes[0].status = 503;
    nodes[1].status = 503;

    const error = await search().catch((e: unknown) => e);
    expect(await readByIds()).to.deep.equal([]);

    expect(error).to.be.instanceOf(Error).with.property('message', 'Error in searchPosts');
    expect(nodes[0].requests).to.deep.equal([SEARCH_PATH, BY_IDS_PATH]);
    expect(nodes[1].requests).to.deep.equal([SEARCH_PATH]);
    expect(nodes[2].requests).to.deep.equal([]);
  });
});
