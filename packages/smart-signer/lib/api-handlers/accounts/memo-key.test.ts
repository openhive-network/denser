import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * `GET /api/memo-key` through the app's `apiHandler`, with the server's chain stood in by
 * `globalThis.memoKeyTestChain`: the accounts the operator's nodes know, and the names asked for.
 */
interface ChainStandIn {
  accounts: Record<string, string>;
  asked: string[];
}
const chain: ChainStandIn = { accounts: {}, asked: [] };
Object.assign(globalThis, { memoKeyTestChain: chain });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const local = (path: string) => new URL(path, import.meta.url).href;

// Under node's type stripping the `@smart-signer/`, `@ui/` and `@transaction/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@transaction/lib/hive-api': stub(
    `const chain = globalThis.memoKeyTestChain;
    export const getAccount = async (name) => {
      chain.asked.push(name);
      return chain.accounts[name] ? { name, memo_key: chain.accounts[name] } : undefined;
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
const { getMemoKey } = await import('./memo-key.ts');
const route = apiHandler({ GET: getMemoKey });

const ALICE_MEMO_KEY = 'STM6LLegbAgLAy28EHrffBVuANFWcFgmqRMW13wBmTExqFE9SCkg4';

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
}

async function askMemoKey(query: Record<string, string | string[]>): Promise<Answer> {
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
  const req = { method: 'GET', url: '/api/memo-key', headers: {}, query };
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}

describe('GET /api/memo-key', () => {
  test("answers the memo key the server's chain has for a valid account name, uncached", async () => {
    chain.accounts = { alice: ALICE_MEMO_KEY };
    chain.asked = [];
    const answer = await askMemoKey({ account: 'alice' });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { memoKey: ALICE_MEMO_KEY });
    assert.equal(answer.headers['cache-control'], 'no-store');
    assert.deepEqual(chain.asked, ['alice']);
  });

  test('answers 404 for an account the chain does not have', async () => {
    chain.accounts = { alice: ALICE_MEMO_KEY };
    const answer = await askMemoKey({ account: 'nobody-here' });
    assert.equal(answer.status, 404);
    assert.deepEqual(answer.body, { error: { message: 'Hive account nobody-here not found' } });
  });

  test('answers 400 for an invalid account name without reading the chain', async () => {
    chain.asked = [];
    for (const query of [{ account: 'Alice' }, { account: 'ab' }, { account: ['alice', 'bob'] }, {}]) {
      const answer = await askMemoKey(query);
      assert.equal(answer.status, 400, JSON.stringify(query));
      assert.deepEqual(answer.body, { error: { message: 'Invalid account name' } });
    }
    assert.deepEqual(chain.asked, []);
  });
});
