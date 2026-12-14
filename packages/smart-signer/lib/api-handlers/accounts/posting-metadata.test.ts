import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * `GET /api/posting-metadata` through the app's `apiHandler`, with the server's chain stood in by
 * `globalThis.postingMetadataTestChain`: the accounts the operator's nodes know, and the names asked for.
 */
interface ChainStandIn {
  accounts: Record<string, string>;
  asked: string[];
}
const chain: ChainStandIn = { accounts: {}, asked: [] };
Object.assign(globalThis, { postingMetadataTestChain: chain });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const local = (path: string) => new URL(path, import.meta.url).href;

// Under node's type stripping the `@smart-signer/`, `@ui/` and `@transaction/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@transaction/lib/hive-api': stub(
    `const chain = globalThis.postingMetadataTestChain;
    export const getAccount = async (name) => {
      chain.asked.push(name);
      return name in chain.accounts ? { name, posting_json_metadata: chain.accounts[name] } : undefined;
    };`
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
const { getPostingMetadata } = await import('./posting-metadata.ts');
const route = apiHandler({ GET: getPostingMetadata });

const ALICE_METADATA = JSON.stringify({ other_app: { theme: 'dark' }, profile: { about: 'bio', witness_owner: 'alice' } });

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
}

async function askPostingMetadata(query: Record<string, string | string[]>): Promise<Answer> {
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
  const req = { method: 'GET', url: '/api/posting-metadata', headers: {}, query };
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}

describe('GET /api/posting-metadata', () => {
  test("answers the posting_json_metadata the server's chain has for a valid account name, uncached", async () => {
    chain.accounts = { alice: ALICE_METADATA };
    chain.asked = [];
    const answer = await askPostingMetadata({ account: 'alice' });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { postingJsonMetadata: ALICE_METADATA });
    assert.equal(answer.headers['cache-control'], 'no-store');
    assert.deepEqual(chain.asked, ['alice']);
  });

  test('answers 404, uncached, for an account the chain does not have', async () => {
    chain.accounts = { alice: ALICE_METADATA };
    const answer = await askPostingMetadata({ account: 'nobody-here' });
    assert.equal(answer.status, 404);
    assert.deepEqual(answer.body, { error: { message: 'Hive account nobody-here not found' } });
    assert.equal(answer.headers['cache-control'], 'no-store');
  });

  test('answers 400 for an invalid account name without reading the chain', async () => {
    chain.asked = [];
    for (const query of [{ account: 'Alice' }, { account: 'ab' }, { account: ['alice', 'bob'] }, {}]) {
      const answer = await askPostingMetadata(query);
      assert.equal(answer.status, 400, JSON.stringify(query));
      assert.deepEqual(answer.body, { error: { message: 'Invalid account name' } });
      assert.equal(answer.headers['cache-control'], 'no-store', JSON.stringify(query));
    }
    assert.deepEqual(chain.asked, []);
  });
});
