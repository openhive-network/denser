import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * `GET /api/comment-metadata` through the app's `apiHandler`, with the server's chain stood in by
 * `globalThis.commentMetadataTestChain`: the answer of `bridge.get_post` for each `author/permlink` the
 * operator's nodes know (an `error` is answered as hivemind's JSON-RPC error), and the reads made.
 */
interface ChainStandIn {
  posts: Record<string, { json_metadata: unknown } | { error: { code: number; message: string; data: string } }>;
  failure?: Error;
  asked: unknown[];
}
const chain: ChainStandIn = { posts: {}, asked: [] };
Object.assign(globalThis, { commentMetadataTestChain: chain });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const local = (path: string) => new URL(path, import.meta.url).href;

// Under node's type stripping the `@smart-signer/`, `@ui/` and `@transaction/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@transaction/lib/read-client': stub(
    `export class JsonRpcApiError extends Error {
      constructor(method, response) { super(method); this.method = method; this.response = response; }
    }`
  ),
  '@transaction/lib/deleted-post': stub(
    `import { JsonRpcApiError } from '@transaction/lib/read-client';
    export const isPostDeletedError = (error) =>
      error instanceof JsonRpcApiError && error.response.error.code === -31999 && / was deleted /.test(error.response.error.data);`
  ),
  '@transaction/lib/chain': stub(
    `import { JsonRpcApiError } from '@transaction/lib/read-client';
    const chain = globalThis.commentMetadataTestChain;
    export const getReadChain = () => ({ api: { bridge: { get_post: async (params) => {
      chain.asked.push(params);
      if (chain.failure) throw chain.failure;
      const post = chain.posts[params.author + '/' + params.permlink];
      if (!post) throw new JsonRpcApiError('bridge.get_post', { error: { code: -32602, message: 'Invalid parameters', data: 'Post ' + params.author + '/' + params.permlink + ' does not exist' } });
      if ('error' in post) throw new JsonRpcApiError('bridge.get_post', post);
      return { author: params.author, permlink: params.permlink, ...post };
    } } } });`
  ),
  '@ui/lib/account-name-rules': local('../../../../ui/lib/account-name-rules.ts'),
  '@ui/lib/logging': stub('const noop = () => {}; export const getLogger = () => ({ error: noop, info: noop });'),
  next: stub('export const NextApiHandler = undefined, NextApiRequest = undefined, NextApiResponse = undefined;'),
  cors: stub('export default () => (req, res, next) => next(); export const CorsOptions = undefined;'),
  '@smart-signer/lib/run-middleware': local('../../run-middleware.ts'),
  '@smart-signer/lib/cors-options': stub('export const corsOptionsDefault = {};'),
  '@smart-signer/lib/validation-error-message': stub('export const validationErrorMessage = (error) => error.message;')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { apiHandler } = await import('../../api.ts');
const { getCommentMetadata } = await import('./comment-metadata.ts');
const route = apiHandler({ GET: getCommentMetadata });

const COMMENT_METADATA = { app: 'peakd/2024.1', format: 'markdown', tags: ['hive'], other_app: { pinned: true } };

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
}

async function askCommentMetadata(query: Record<string, string | string[]>): Promise<Answer> {
  const answer: Answer = { status: 200, headers: {}, body: undefined };
  const res = {
    getHeader: (name: string) => answer.headers[name.toLowerCase()],
    setHeader(name: string, value: unknown) {
      answer.headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      answer.status = code;
      return this;
    },
    json(body: unknown) {
      answer.body = body;
      return this;
    },
    end() {
      return this;
    }
  };
  const req = { method: 'GET', url: '/api/comment-metadata', headers: {}, query };
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}

describe('GET /api/comment-metadata', () => {
  test("answers the json_metadata the server's chain has for the comment, uncached", async () => {
    chain.posts = { 'alice/re-bob-1': { json_metadata: COMMENT_METADATA } };
    chain.failure = undefined;
    chain.asked = [];
    const answer = await askCommentMetadata({ author: 'alice', permlink: 're-bob-1' });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { jsonMetadata: COMMENT_METADATA });
    assert.equal(answer.headers['cache-control'], 'no-store');
    assert.deepEqual(chain.asked, [{ author: 'alice', permlink: 're-bob-1', observer: '' }]);
  });

  test('answers 404 for a comment the chain does not have, or its author deleted', async () => {
    chain.posts = {
      'alice/gone': { error: { code: -31999, message: 'Invalid parameters', data: 'Post alice/gone was deleted 1 time(s)' } }
    };
    chain.failure = undefined;
    for (const permlink of ['never-was', 'gone']) {
      const answer = await askCommentMetadata({ author: 'alice', permlink });
      assert.equal(answer.status, 404, permlink);
      assert.deepEqual(answer.body, { error: { message: `Comment alice/${permlink} not found` } });
    }
  });

  test('answers a failure, not 404, when the nodes cannot answer', async () => {
    chain.posts = {};
    chain.failure = new Error('connect ECONNREFUSED');
    const answer = await askCommentMetadata({ author: 'alice', permlink: 're-bob-1' });
    chain.failure = undefined;
    assert.equal(answer.status, 500);
    assert.equal(answer.headers['cache-control'], undefined);
  });

  test('answers 400 for an invalid author or permlink without reading the chain', async () => {
    chain.asked = [];
    const invalid = [
      [{ author: 'Alice', permlink: 'p' }, 'Invalid author'],
      [{ author: ['alice', 'bob'], permlink: 'p' }, 'Invalid author'],
      [{ permlink: 'p' }, 'Invalid author'],
      [{ author: 'alice', permlink: '' }, 'Invalid permlink'],
      [{ author: 'alice', permlink: 'x'.repeat(256) }, 'Invalid permlink'],
      [{ author: 'alice', permlink: ['a', 'b'] }, 'Invalid permlink'],
      [{ author: 'alice' }, 'Invalid permlink']
    ] as const;
    for (const [query, message] of invalid) {
      const answer = await askCommentMetadata(query);
      assert.equal(answer.status, 400, JSON.stringify(query));
      assert.deepEqual(answer.body, { error: { message } });
    }
    assert.deepEqual(chain.asked, []);
  });
});
