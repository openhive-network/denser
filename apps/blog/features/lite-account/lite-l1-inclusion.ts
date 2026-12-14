import { canonicalize, JcsError, l2Expiration, type L2Transaction } from '@hiveio/lite-account';
import type {
  IrreversibleBlock,
  IrreversibleOperation,
  IrreversibleTransactionResponse
} from '@smart-signer/lib/api-handlers/chain/irreversible-transaction';
import { LiteAuthorityError } from './lite-authority-query';
import { chainTimeMs } from './lite-authority-state';

// The gateway's authority read and its "applied" are its word alone. Where a step cannot be undone
// (giving up the owner key), the browser asks the app's server, which reads only the operator's API
// nodes (DR-009), not the gateway nor the node the visitor picked, whether the edit it signed is on L1: in an irreversible block, as the custom_json of the account
// app carrying exactly that transaction, before its expiration. The app id is the deployment's
// pinned one, never the gateway's word. "Before its expiration" is lite_account's own window
// (hive/l2_framework's `check_expiration`): an expiration more than an hour past the block time is
// recorded `expired`, never applied. lite_account (through hive/l2_framework's
// `process_block_range`) applies every custom_json under its id whoever broadcast it and in either
// auth form, so the broadcaster is not checked; it applies an owner-signed edit so included unless
// the key no longer is an owner, which only an earlier owner edit could have done.

export type L1Operation = IrreversibleOperation;

export type L1Block = IrreversibleBlock;

/**
 * The L1 reads of the check: the irreversible block including a transaction expiring at
 * `expiration` (null while none does), and `database_api.get_dynamic_global_properties`, whose head
 * block `time` an edit's expiration is built from.
 */
export type L1Reads = {
  findIrreversibleBlock(params: { transaction_id: string; expiration: string }): Promise<L1Block | null>;
  getDynamicGlobalProperties(params: Record<string, never>): Promise<{ time: string }>;
};

/** How far past the block time lite_account still applies an L2 transaction's expiration. */
const MAX_EXPIRATION_AHEAD_MS = 60 * 60 * 1000;

/** When to ask for the transaction again: an L1 block every 3 s, irreversible a block or two later. */
const INCLUSION_POLL_MS = [0, 3000, 3000, 6000, 9000, 12000, 15000];

const CUSTOM_JSON = 'custom_json_operation';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The irreversible block including a transaction as the app's server reads it from the operator's
 * nodes (`GET /api/irreversible-transaction`), whatever node the browser uses.
 */
async function serverIrreversibleBlock(params: { transaction_id: string; expiration: string }): Promise<L1Block | null> {
  const [{ fetchJson }, { appApiPath }] = await Promise.all([
    import('@smart-signer/lib/fetch-json'),
    import('@ui/lib/app-api-path')
  ]);
  const query = new URLSearchParams({ id: params.transaction_id, expiration: params.expiration });
  const answer = await fetchJson<Partial<IrreversibleTransactionResponse> | null>(
    appApiPath(`/api/irreversible-transaction?${query}`),
    { cache: 'no-store' }
  );
  return answer?.block ?? null;
}

/**
 * The L1 reads of the app: the inclusion asked of the app's server, the head block time of the
 * browser's API nodes (the read client's failover across them).
 */
export async function appL1Reads(): Promise<L1Reads> {
  const { getReadChain } = await import('@transaction/lib/chain');
  return {
    findIrreversibleBlock: serverIrreversibleBlock,
    getDynamicGlobalProperties: (params) => getReadChain().api.database_api.get_dynamic_global_properties(params)
  };
}

async function irreversibleBlockOf(reads: L1Reads, trxId: string, expiration: string): Promise<L1Block | undefined> {
  for (const delay of INCLUSION_POLL_MS) {
    await sleep(delay);
    // A failed lookup is asked again; the last one leaves the edit unconfirmed
    const block = await reads.findIrreversibleBlock({ transaction_id: trxId, expiration }).catch(() => null);
    if (block) return block;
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
  // Negated so that a time that does not parse (NaN) fails the bound rather than skip it
  if (!(chainTimeMs(tx.expiration) <= chainTimeMs(block.timestamp) + MAX_EXPIRATION_AHEAD_MS)) return false;
  return block.transactions[index]?.operations.some((op) => carries(op, tx, app)) ?? false;
}

/**
 * Resolves once `reads` show the L1 transaction `trxId` (as the gateway named it) in an irreversible
 * block, carrying `tx` as the custom_json of lite_account's app id `app` before `tx`'s expiration and
 * at most an hour before it, as lite_account applies it; otherwise rejects with `not_applied`, at once
 * for a `tx` of another app, else after about 50 s.
 */
export async function confirmIncludedOnL1(reads: L1Reads, trxId: string, tx: L2Transaction, app: string): Promise<void> {
  if (tx.app !== app) throw new LiteAuthorityError('not_applied', `the edit relayed as ${trxId} is for ${tx.app}, not ${app}`);
  const block = await irreversibleBlockOf(reads, trxId, tx.expiration);
  if (block && blockCarries(block, trxId, tx, app)) return;
  throw new LiteAuthorityError('not_applied', `no irreversible block carries the edit relayed as ${trxId}`);
}

/**
 * The head block time `reads` give (chain time format), from which an edit's expiration is built:
 * the local clock may be off by more than lite_account's hour. Rejects when the node names no time.
 */
export async function chainHeadTime(reads: L1Reads): Promise<string> {
  const { time } = await reads.getDynamicGlobalProperties({});
  if (typeof time !== 'string' || Number.isNaN(chainTimeMs(time)))
    throw new LiteAuthorityError('unavailable', `the API node names no head block time (${String(time)})`);
  return time;
}

/**
 * An edit's expiration, `l2Expiration`'s 10 minutes counted from the head block time `reads` (the
 * browser's API nodes unless given) name rather than the local clock: lite_account records an edit
 * expiring more than an hour past its block time `expired`. Rejects as `chainHeadTime` does.
 */
export async function chainL2Expiration(reads?: L1Reads): Promise<string> {
  return l2Expiration(undefined, chainTimeMs(await chainHeadTime(reads ?? (await appL1Reads()))));
}
