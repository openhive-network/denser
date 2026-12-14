import createHttpError from 'http-errors';
import type { NextApiHandler } from 'next';
import { getReadChain } from '@transaction/lib/chain';

export type IrreversibleOperation = { type: string; value: Record<string, unknown> };

/** A block as `block_api.get_block` answers it; answered cut down to the one transaction asked about. */
export type IrreversibleBlock = {
  timestamp: string;
  transaction_ids: string[];
  transactions: { operations: IrreversibleOperation[] }[];
};

/** What `GET /api/irreversible-transaction` answers: `block` null while no irreversible block includes it. */
export interface IrreversibleTransactionResponse {
  block: IrreversibleBlock | null;
}

type L1Reads = {
  findTransaction(params: { transaction_id: string; expiration: string }): Promise<{ status: string; block_num?: number }>;
  getBlock(params: { block_num: number }): Promise<{ block?: IrreversibleBlock }>;
};

const TRANSACTION_ID_PATTERN = /^[0-9a-f]{40}$/;
/** hived's time: UTC to the second, without a zone. */
const CHAIN_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const IRREVERSIBLE = 'within_irreversible_block';

const serverReads: L1Reads = {
  findTransaction: (params) => getReadChain().api.transaction_status_api.find_transaction(params),
  getBlock: (params) => getReadChain().api.block_api.get_block(params)
};

function readParam(value: string | string[] | undefined, pattern: RegExp, name: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new createHttpError.BadRequest(`Invalid ${name}`);
  return value;
}

async function irreversibleBlockOf(trxId: string, expiration: string): Promise<IrreversibleBlock | null> {
  const found = await serverReads.findTransaction({ transaction_id: trxId, expiration });
  if (found.status !== IRREVERSIBLE || typeof found.block_num !== 'number') return null;
  const { block } = await serverReads.getBlock({ block_num: found.block_num });
  const index = block?.transaction_ids.indexOf(trxId) ?? -1;
  const transaction = block?.transactions[index];
  if (!block || !transaction) return null;
  return { timestamp: block.timestamp, transaction_ids: [trxId], transactions: [{ operations: transaction.operations }] };
}

/**
 * `GET /api/irreversible-transaction?id=<id>&expiration=<chain time>`: the irreversible block that
 * includes the transaction `id` expiring at `expiration`, holding only that transaction, as
 * `transaction_status_api.find_transaction` and `block_api.get_block` answer on the server, so on the
 * operator's API nodes only (DR-009) whatever node the browser uses. Answers 400 for a malformed id or
 * expiration, before any read. Never cached: the answer changes with every block.
 */
export const getIrreversibleTransaction: NextApiHandler<IrreversibleTransactionResponse> = async (req, res) => {
  const trxId = readParam(req.query.id, TRANSACTION_ID_PATTERN, 'transaction id');
  const expiration = readParam(req.query.expiration, CHAIN_TIME_PATTERN, 'expiration');
  const block = await irreversibleBlockOf(trxId, expiration);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ block });
};
