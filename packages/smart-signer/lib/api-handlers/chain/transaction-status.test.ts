import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * `GET /api/transaction-status` through the app's `apiHandler`, with the server's chain stood in by
 * `globalThis.transactionStatusTestChain`: the status the operator's nodes answer per id, the error they
 * fail with, and the params of each `find_transaction` asked.
 */
interface ChainStandIn {
  statuses: Record<string, string>;
  failure: Error | null;
  asked: object[];
}
const chain: ChainStandIn = { statuses: {}, failure: null, asked: [] };
Object.assign(globalThis, { transactionStatusTestChain: chain });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const local = (path: string) => new URL(path, import.meta.url).href;

// Under node's type stripping the `@smart-signer/`, `@ui/` and `@transaction/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@transaction/lib/chain': stub(
    `const chain = globalThis.transactionStatusTestChain;
    export const getReadChain = () => ({
      api: {
        transaction_status_api: {
          find_transaction: async (params) => {
            chain.asked.push(params);
            if (chain.failure) throw chain.failure;
            return { status: chain.statuses[params.transaction_id] ?? 'unknown' };
          }
        }
      }
    });`
  ),
  '@transaction/lib/transaction-inclusion': local('../../../../transaction/lib/transaction-inclusion.ts'),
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
const { getTransactionStatus } = await import('./transaction-status.ts');
const route = apiHandler({ GET: getTransactionStatus });

const HF26_ID = 'a'.repeat(40);
const LEGACY_ID = 'b'.repeat(40);
const EXPIRATION = '2026-12-13T22:18:03';

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
}

async function askTransactionStatus(query: Record<string, string | string[]>): Promise<Answer> {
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
  const req = { method: 'GET', url: '/api/transaction-status', headers: {}, query };
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}

function reset(statuses: Record<string, string> = {}) {
  chain.statuses = statuses;
  chain.failure = null;
  chain.asked = [];
}

describe('GET /api/transaction-status', () => {
  test('asks find_transaction about each id with the expiration and answers uncached', async () => {
    reset({ [LEGACY_ID]: 'within_irreversible_block' });
    const answer = await askTransactionStatus({ id: [HF26_ID, LEGACY_ID], expiration: EXPIRATION });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { outcome: 'applied' });
    assert.equal(answer.headers['cache-control'], 'no-store');
    assert.deepEqual(chain.asked, [
      { transaction_id: HF26_ID, expiration: EXPIRATION },
      { transaction_id: LEGACY_ID, expiration: EXPIRATION }
    ]);
  });

  test('answers each outcome the statuses tell, asking again on every request', async () => {
    const cases: [Record<string, string>, string][] = [
      [{ [HF26_ID]: 'within_reversible_block' }, 'applied'],
      [{ [HF26_ID]: 'expired_irreversible' }, 'expired'],
      [{ [HF26_ID]: 'too_old' }, 'too_old'],
      [{ [HF26_ID]: 'within_mempool' }, 'may_still_apply'],
      [{ [HF26_ID]: 'expired_reversible' }, 'may_still_apply'],
      [{}, 'may_still_apply']
    ];
    for (const [statuses, outcome] of cases) {
      reset(statuses);
      const answer = await askTransactionStatus({ id: HF26_ID, expiration: EXPIRATION });
      assert.deepEqual(answer.body, { outcome }, JSON.stringify(statuses));
      assert.equal(chain.asked.length, 1);
    }
  });

  test('asks without an expiration when none is given', async () => {
    reset();
    await askTransactionStatus({ id: HF26_ID });
    assert.deepEqual(chain.asked, [{ transaction_id: HF26_ID }]);
  });

  test("answers 500 when the operator's nodes cannot be read", async () => {
    reset();
    chain.failure = new Error('every operator node failed');
    const answer = await askTransactionStatus({ id: HF26_ID, expiration: EXPIRATION });
    assert.equal(answer.status, 500);
    assert.equal(answer.headers['cache-control'], undefined);
  });

  test('answers 400 for malformed ids or expiration without reading the chain', async () => {
    reset();
    const queries: Record<string, string | string[]>[] = [
      {},
      { id: 'xyz' },
      { id: HF26_ID.toUpperCase() },
      { id: [HF26_ID, LEGACY_ID, 'c'.repeat(40)] },
      { id: HF26_ID, expiration: '2026-12-13T22:18:03Z' },
      { id: HF26_ID, expiration: 'tomorrow' },
      { id: HF26_ID, expiration: [EXPIRATION, EXPIRATION] }
    ];
    for (const query of queries) {
      const answer = await askTransactionStatus(query);
      assert.equal(answer.status, 400, JSON.stringify(query));
    }
    assert.deepEqual(chain.asked, []);
  });
});
