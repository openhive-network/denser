import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * `GET /api/vesting-totals` through the app's `apiHandler`, with the server's chain stood in by
 * `globalThis.vestingTotalsTestChain`: the global properties the operator's nodes answer, or the
 * error they fail with, and how often they were read.
 */
interface ChainStandIn {
  globals: Record<string, unknown>;
  failure: Error | null;
  reads: number;
}
const chain: ChainStandIn = { globals: {}, failure: null, reads: 0 };
Object.assign(globalThis, { vestingTotalsTestChain: chain });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const local = (path: string) => new URL(path, import.meta.url).href;

// Under node's type stripping the `@smart-signer/`, `@ui/` and `@transaction/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@transaction/lib/hive-api': stub(
    `const chain = globalThis.vestingTotalsTestChain;
    export const getDynamicGlobalProperties = async () => {
      chain.reads++;
      if (chain.failure) throw chain.failure;
      return chain.globals;
    };`
  ),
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
const { getVestingTotals } = await import('./vesting-totals.ts');
const route = apiHandler({ GET: getVestingTotals });

const FUND = { amount: '180000000000', precision: 3, nai: '@@000000021' };
const SHARES = { amount: '330000000000000000', precision: 6, nai: '@@000000037' };

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
}

async function askVestingTotals(method = 'GET'): Promise<Answer> {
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
  const req = { method, url: '/api/vesting-totals', headers: {}, query: {} };
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}

describe('GET /api/vesting-totals', () => {
  test("answers only the two vesting totals the server's chain reports, uncached, on every request", async () => {
    chain.globals = { total_vesting_fund_hive: FUND, total_vesting_shares: SHARES, head_block_number: 1 };
    chain.failure = null;
    chain.reads = 0;
    for (let request = 0; request < 2; request++) {
      const answer = await askVestingTotals();
      assert.equal(answer.status, 200);
      assert.deepEqual(answer.body, { total_vesting_fund_hive: FUND, total_vesting_shares: SHARES });
      assert.equal(answer.headers['cache-control'], 'no-store');
    }
    assert.equal(chain.reads, 2);
  });

  test("answers 500 without totals when the operator's nodes cannot be read", async () => {
    chain.failure = new Error('every operator node failed');
    const answer = await askVestingTotals();
    assert.equal(answer.status, 500);
    assert.deepEqual(answer.body, { error: { message: 'Internal Server Error' }, status: 500 });
    assert.equal(answer.headers['cache-control'], undefined);
  });

  test('refuses another method without reading the chain', async () => {
    chain.failure = null;
    chain.reads = 0;
    const answer = await askVestingTotals('POST');
    assert.equal(answer.status, 405);
    assert.equal(chain.reads, 0);
  });
});
