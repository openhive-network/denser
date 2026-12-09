import { canonicalize, JcsError, type L2Transaction } from '@hiveio/lite-account';
import { LiteAuthorityError } from './lite-authority-query';

// The gateway's authority read and its "applied" are its word alone. Where a step cannot be undone
// (giving up the owner key), the browser asks the Hive API nodes it reads from, not the gateway,
// whether the edit it signed is on L1: in an irreversible block, as the custom_json of the account
// app carrying exactly that transaction, before its expiration. The app id is the deployment's
// pinned one, never the gateway's word. lite_account (through hive/l2_framework's
// `process_block_range`) applies every custom_json under its id whoever broadcast it and in either
// auth form, so the broadcaster is not checked; it applies an owner-signed edit so included unless
// the key no longer is an owner, which only an earlier owner edit could have done.

export type L1Operation = { type: string; value: Record<string, unknown> };

export type L1Block = {
  timestamp: string;
  transaction_ids: string[];
  transactions: { operations: L1Operation[] }[];
};

/** The two L1 reads the check makes: `transaction_status_api.find_transaction` and `block_api.get_block`. */
export type L1Reads = {
  findTransaction(params: { transaction_id: string }): Promise<{ status: string; block_num?: number }>;
  getBlock(params: { block_num: number }): Promise<{ block?: L1Block }>;
};

/** When to ask for the transaction again: an L1 block every 3 s, irreversible a block or two later. */
const INCLUSION_POLL_MS = [0, 3000, 3000, 6000, 9000, 12000, 15000];

const IRREVERSIBLE = 'within_irreversible_block';
const CUSTOM_JSON = 'custom_json_operation';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The L1 reads of the browser's API nodes (the read client's failover across them). */
export async function nodeL1Reads(): Promise<L1Reads> {
  const { getReadChain } = await import('@transaction/lib/chain');
  return {
    findTransaction: (params) => getReadChain().api.transaction_status_api.find_transaction(params),
    getBlock: (params) => getReadChain().api.block_api.get_block(params)
  };
}

async function irreversibleBlockOf(reads: L1Reads, trxId: string): Promise<number | undefined> {
  for (const delay of INCLUSION_POLL_MS) {
    await sleep(delay);
    // A failed lookup is asked again; the last one leaves the edit unconfirmed
    const found = await reads.findTransaction({ transaction_id: trxId }).catch(() => null);
    if (found?.status === IRREVERSIBLE && typeof found.block_num === 'number') return found.block_num;
  }
  return undefined;
}

function canonicalJson(json: string): string | undefined {
  try {
    return canonicalize(JSON.parse(json));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof JcsError) return undefined;
    throw error;
  }
}

const carries = (op: L1Operation, tx: L2Transaction, app: string): boolean =>
  op.type === CUSTOM_JSON &&
  op.value.id === app &&
  typeof op.value.json === 'string' &&
  canonicalJson(op.value.json) === canonicalize(tx);

function blockCarries(block: L1Block, trxId: string, tx: L2Transaction, app: string): boolean {
  const index = block.transaction_ids.indexOf(trxId);
  // Chain times share one format (UTC, seconds, no zone), so they compare as strings
  if (index < 0 || !(block.timestamp < tx.expiration)) return false;
  return block.transactions[index]?.operations.some((op) => carries(op, tx, app)) ?? false;
}

/**
 * Resolves once `reads` show the L1 transaction `trxId` (as the gateway named it) in an irreversible
 * block, carrying `tx` as the custom_json of lite_account's app id `app` before `tx`'s expiration;
 * otherwise rejects with `not_applied`, at once for a `tx` of another app, else after about 50 s. A
 * failed block read rejects with its error.
 */
export async function confirmIncludedOnL1(reads: L1Reads, trxId: string, tx: L2Transaction, app: string): Promise<void> {
  if (tx.app !== app) throw new LiteAuthorityError('not_applied', `the edit relayed as ${trxId} is for ${tx.app}, not ${app}`);
  const blockNum = await irreversibleBlockOf(reads, trxId);
  const block = blockNum === undefined ? undefined : (await reads.getBlock({ block_num: blockNum })).block;
  if (block && blockCarries(block, trxId, tx, app)) return;
  throw new LiteAuthorityError('not_applied', `no irreversible block carries the edit relayed as ${trxId}`);
}
