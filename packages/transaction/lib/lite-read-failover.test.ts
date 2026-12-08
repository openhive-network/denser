import { describe, it } from 'mocha';
import { expect } from 'chai';
import { createLiteApiProbe, createPostsReader, type TPostsApi } from './lite-api';
import { NodeHealth } from './node-health';
import { createReadClient, type IReadTransport } from './read-client';
import { ReadTransportError } from './read-transport';
import { wrapChainWithServerFailover } from './server-failover';

/**
 * A post read over the server's read chain, `lite.*` first, while the name of a node does not
 * resolve: its requests get no answer before the connection is made, and end only when their own
 * timeout aborts them, as `fetch` does while the lookup hangs.
 */

type PostsChainApi = { lite: TPostsApi; bridge: TPostsApi };

const UNRESOLVABLE = 'https://unresolvable.example';
const SECOND = 'https://second.example';
const THIRD = 'https://third.example';

const BUDGET_MS = 900;
const BASE_TIMEOUT_MS = 5_000;

const LITE_INFO = {
  version: '1.0',
  modes: ['native'],
  render_base: 'https://hive.blog',
  apps: { posts: 'lite_posts' },
  methods: ['get_post']
};

const lookupHangs = (unresolvable: ReadonlySet<string>): IReadTransport => ({
  request: (request) =>
    unresolvable.has(request.endpoint)
      ? new Promise((_resolve, reject) =>
          setTimeout(
            () =>
              reject(
                new ReadTransportError(
                  'Request timed out',
                  request,
                  undefined,
                  new DOMException('The operation was aborted due to timeout', 'TimeoutError')
                )
              ),
            request.timeout
          )
        )
      : Promise.resolve({ response: { jsonrpc: '2.0', id: 1, result: { node: request.endpoint } } })
});

const setup = (unresolvable: readonly string[]) => {
  const transport = lookupHangs(new Set(unresolvable));
  const createChain = (apiEndpoint: string, timeoutMs: number) =>
    createReadClient<PostsChainApi, object>({
      getConfig: () => ({ chainId: 'beeab0de', apiEndpoint, restApiEndpoint: apiEndpoint, timeoutMs }),
      transport,
      restApiDefinition: {}
    });
  const chain = wrapChainWithServerFailover(createChain(UNRESOLVABLE, BASE_TIMEOUT_MS), {
    fallbackNodes: [SECOND, THIRD],
    createNodeChain: createChain,
    health: new NodeHealth(),
    isTransportError: (error) => error instanceof ReadTransportError
  });
  const probe = createLiteApiProbe({ fetchInfo: async () => LITE_INFO });
  // The lite node was found lite-aware before its name stopped resolving.
  const findLite = async () => ({ node: UNRESOLVABLE, info: LITE_INFO });
  const read = createPostsReader(() => chain, probe, findLite, { budgetMs: BUDGET_MS });
  return { read };
};

const getPost = (api: TPostsApi): Promise<unknown> => api.get_post({ author: 'alice', permlink: 'p', observer: 'hive.blog' });

const timed = async <T>(call: () => Promise<T>) => {
  const startedAt = Date.now();
  const result = await call();
  return { result, ms: Date.now() - startedAt };
};

describe('lite.* post read with a node whose name does not resolve', function () {
  this.timeout(5_000);

  it('is served through lite.* by the next node within the lite read budget', async () => {
    const { read } = setup([UNRESOLVABLE]);

    const { result, ms } = await timed(() => read(getPost, async () => 'stock'));

    expect(result).to.deep.equal({ node: SECOND });
    expect(ms).to.be.below(BUDGET_MS);
  });

  it('fails a did:lite: post read as a transport error within its budget when no node resolves', async () => {
    const { read } = setup([UNRESOLVABLE, SECOND, THIRD]);

    const startedAt = Date.now();
    const error = await read(getPost, undefined, { liteOnly: true }).catch((e: unknown) => e);

    expect(error).to.be.instanceOf(ReadTransportError);
    expect(Date.now() - startedAt).to.be.below(BUDGET_MS + 200);
  });

  it('reads the stock way when no node resolves', async () => {
    const { read } = setup([UNRESOLVABLE, SECOND, THIRD]);

    expect(await read(getPost, async () => 'stock')).to.equal('stock');
  });
});
