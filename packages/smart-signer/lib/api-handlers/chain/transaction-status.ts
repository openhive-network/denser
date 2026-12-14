import createHttpError from 'http-errors';
import type { NextApiHandler } from 'next';
import { getReadChain } from '@transaction/lib/chain';
import { type TransactionOutcome, transactionStatusVia } from '@transaction/lib/transaction-inclusion';

/** What `GET /api/transaction-status` answers. */
export interface TransactionStatusResponse {
  outcome: TransactionOutcome;
}

/** A transaction's HF26 and legacy ids: at most these two are asked about. */
const MAX_IDS = 2;
const TRANSACTION_ID_PATTERN = /^[0-9a-f]{40}$/;
/** hived's time: UTC to the second, without a zone. */
const CHAIN_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

const lookUpTransactionStatus = transactionStatusVia((params) =>
  getReadChain().api.transaction_status_api.find_transaction(params)
);

function readTransactionIds(id: string | string[] | undefined): string[] {
  const ids = [...new Set(typeof id === 'string' ? [id] : (id ?? []))];
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((value) => TRANSACTION_ID_PATTERN.test(value))) {
    throw new createHttpError.BadRequest('Invalid transaction id');
  }
  return ids;
}

function readExpiration(expiration: string | string[] | undefined): Date | undefined {
  if (expiration === undefined) return undefined;
  const date =
    typeof expiration === 'string' && CHAIN_TIME_PATTERN.test(expiration) ? new Date(`${expiration}Z`) : undefined;
  if (!date || Number.isNaN(date.getTime())) throw new createHttpError.BadRequest('Invalid expiration');
  return date;
}

/**
 * `GET /api/transaction-status?id=<id>[&id=<id>][&expiration=<chain time>]`: what the chain says of a
 * transaction known by the ids (its HF26 and legacy ids), expiring at `expiration` when given, asked of
 * `transaction_status_api.find_transaction` on the server, so of the operator's API nodes only (DR-009)
 * whatever node the browser uses. Answers 400 for a malformed id or expiration, before any read. Never
 * cached: the answer changes with every block.
 */
export const getTransactionStatus: NextApiHandler<TransactionStatusResponse> = async (req, res) => {
  const transactionIds = readTransactionIds(req.query.id);
  const expiration = readExpiration(req.query.expiration);
  const outcome = await lookUpTransactionStatus(transactionIds, expiration);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ outcome });
};
