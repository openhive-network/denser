import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * `GET /api/irreversible-transaction` through the app's `apiHandler`, with the server's chain stood in
 * by `globalThis.irreversibleTransactionTestChain`: the status and block number the operator's nodes
 * answer per id, the blocks by number, the error they fail with, and the reads asked.
 */
interface ChainStandIn {
  found: Record<string, { status: string; block_num?: number }>;
  blocks: Record<number, unknown>;
  failure: Error | null;
  asked: [string, object][];
}
const chain: ChainStandIn = { found: {}, blocks: {}, failure: null, asked: [] };
Object.assign(globalThis, { irreversibleTransactionTestChain: chain });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const local = (path: string) => new URL(path, import.meta.url).href;

// Under node's type stripping the `@smart-signer/`, `@ui/` and `@transaction/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@transaction/lib/chain': stub(
    `const chain = globalThis.irreversibleTransactionTestChain;
    const read = (method, answer) => async (params) => {
      chain.asked.push([method, params]);
      if (chain.failure) throw chain.failure;
      return answer(params);
    };
    export const getReadChain = () => ({
      api: {
        transaction_status_api: {
          find_transaction: read('find_transaction', (params) => chain.found[params.transaction_id] ?? { status: 'unknown' })
        },
        block_api: {
          get_block: read('get_block', (params) => ({ block: chain.blocks[params.block_num] }))
        }
      }
    });`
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
const { getIrreversibleTransaction } = await import('./irreversible-transaction.ts');
const route = apiHandler({ GET: getIrreversibleTransaction });

const TRX_ID = 'a'.repeat(40);
const OTHER_ID = 'b'.repeat(40);
const EXPIRATION = '2026-12-13T22:18:03';
const TIMESTAMP = '2026-12-13T22:10:00';
const operation = (id: string) => ({ type: 'custom_json_operation', value: { id, json: '{}' } });
const BLOCK = {
  timestamp: TIMESTAMP,
  witness: 'someone',
  transaction_ids: [OTHER_ID, TRX_ID],
  transactions: [{ operations: [operation('other')] }, { operations: [operation('lite_account')] }]
};

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: unknown;
}

async function askIrreversibleTransaction(query: Record<string, string | string[]>): Promise<Answer> {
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
  const req = { method: 'GET', url: '/api/irreversible-transaction', headers: {}, query };
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}

function reset(found: ChainStandIn['found'] = {}, blocks: ChainStandIn['blocks'] = {}) {
  chain.found = found;
  chain.blocks = blocks;
  chain.failure = null;
  chain.asked = [];
}

describe('GET /api/irreversible-transaction', () => {
  test('answers the including irreversible block cut down to the transaction, uncached', async () => {
    reset({ [TRX_ID]: { status: 'within_irreversible_block', block_num: 7 } }, { 7: BLOCK });
    const answer = await askIrreversibleTransaction({ id: TRX_ID, expiration: EXPIRATION });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, {
      block: { timestamp: TIMESTAMP, transaction_ids: [TRX_ID], transactions: [{ operations: [operation('lite_account')] }] }
    });
    assert.equal(answer.headers['cache-control'], 'no-store');
    assert.deepEqual(chain.asked, [
      ['find_transaction', { transaction_id: TRX_ID, expiration: EXPIRATION }],
      ['get_block', { block_num: 7 }]
    ]);
  });

  test('answers no block, without reading one, while the transaction is not irreversible', async () => {
    for (const found of [{ status: 'within_reversible_block', block_num: 7 }, { status: 'within_mempool' }, { status: 'unknown' }]) {
      reset({ [TRX_ID]: found }, { 7: BLOCK });
      const answer = await askIrreversibleTransaction({ id: TRX_ID, expiration: EXPIRATION });
      assert.deepEqual(answer.body, { block: null }, JSON.stringify(found));
      assert.deepEqual(chain.asked.map(([method]) => method), ['find_transaction']);
    }
  });

  test('answers no block when the named block is missing or does not hold the transaction', async () => {
    const elsewhere = { ...BLOCK, transaction_ids: [OTHER_ID], transactions: [BLOCK.transactions[0]] };
    for (const blocks of [{}, { 7: elsewhere }]) {
      reset({ [TRX_ID]: { status: 'within_irreversible_block', block_num: 7 } }, blocks);
      const answer = await askIrreversibleTransaction({ id: TRX_ID, expiration: EXPIRATION });
      assert.deepEqual(answer.body, { block: null });
    }
  });

  test("answers 500 when the operator's nodes cannot be read", async () => {
    reset();
    chain.failure = new Error('every operator node failed');
    const answer = await askIrreversibleTransaction({ id: TRX_ID, expiration: EXPIRATION });
    assert.equal(answer.status, 500);
    assert.equal(answer.headers['cache-control'], undefined);
  });

  test('answers 400 for a malformed or missing id or expiration without reading the chain', async () => {
    reset();
    const queries: Record<string, string | string[]>[] = [
      {},
      { id: TRX_ID },
      { expiration: EXPIRATION },
      { id: 'xyz', expiration: EXPIRATION },
      { id: TRX_ID.toUpperCase(), expiration: EXPIRATION },
      { id: [TRX_ID, OTHER_ID], expiration: EXPIRATION },
      { id: TRX_ID, expiration: '2026-12-13T22:18:03Z' },
      { id: TRX_ID, expiration: [EXPIRATION, EXPIRATION] }
    ];
    for (const query of queries) {
      const answer = await askIrreversibleTransaction(query);
      assert.equal(answer.status, 400, JSON.stringify(query));
    }
    assert.deepEqual(chain.asked, []);
  });
});
