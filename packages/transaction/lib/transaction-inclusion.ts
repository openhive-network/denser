import type { TTransactionPackType } from '@hiveio/wax';

export const INCLUSION_TIMEOUT_MS = 10_000;

/** What the bot passes for each block it scans: the watched transactions that block includes, by id. */
export interface IScannedBlock {
  transactions: Partial<Record<string, unknown>>;
}

/** The part of a WorkerBee bot that reports each block it scans and the watched transactions in it. */
export interface ITransactionIdObserver {
  observe: {
    onTransactionIds(...transactionIds: string[]): {
      onBlock(): {
        subscribe(observer: { next: (block: IScannedBlock) => void; error: (error: unknown) => void }): {
          unsubscribe(): void;
        };
      };
    };
  };
}

/** `transaction_status_api.find_transaction`: where the node saw a transaction, by its id in blocks. */
export type FindTransaction = (params: {
  transaction_id: string;
  expiration?: string;
}) => Promise<{ status: string }>;

/**
 * What the chain says of a sent transaction: `applied` when a block includes it, `expired` when it
 * expired in an irreversible block without any including it, `too_old` when it can no longer apply but
 * the node no longer tells whether it did, `may_still_apply` otherwise.
 */
export type TransactionOutcome = 'applied' | 'expired' | 'too_old' | 'may_still_apply';

const TRANSACTION_OUTCOMES: ReadonlySet<string> = new Set<TransactionOutcome>([
  'applied',
  'expired',
  'too_old',
  'may_still_apply'
]);

export function isTransactionOutcome(value: unknown): value is TransactionOutcome {
  return typeof value === 'string' && TRANSACTION_OUTCOMES.has(value);
}

/**
 * Asks what the chain says of a transaction known by any of `transactionIds` (its HF26 and legacy ids),
 * expiring at `expiration` when known; rejects when it cannot tell.
 */
export type TransactionStatusLookup = (
  transactionIds: readonly string[],
  expiration?: Date
) => Promise<TransactionOutcome>;

/**
 * Asks the node whether a block includes a transaction known by any of `transactionIds`; rejects
 * when the node cannot tell.
 */
export type InclusionLookup = (transactionIds: readonly string[]) => Promise<boolean>;

const IN_BLOCK_STATUSES = new Set(['within_reversible_block', 'within_irreversible_block']);
const EXPIRED_STATUS = 'expired_irreversible';
const TOO_OLD_STATUS = 'too_old';

/**
 * The outcome `find_transaction`'s statuses for the ids of one transaction tell: `applied` when one id
 * is in a block; `expired` when every id expired irreversibly; `too_old` when every id expired
 * irreversibly or is too old; `may_still_apply` otherwise.
 */
export function transactionOutcomeOf(statuses: readonly string[]): TransactionOutcome {
  if (statuses.some((status) => IN_BLOCK_STATUSES.has(status))) return 'applied';
  if (statuses.length === 0) return 'may_still_apply';
  if (statuses.every((status) => status === EXPIRED_STATUS)) return 'expired';
  if (statuses.every((status) => status === EXPIRED_STATUS || status === TOO_OLD_STATUS)) return 'too_old';
  return 'may_still_apply';
}

/** `expiration` as hived names it: UTC to the second, without a zone (`2026-11-07T02:06:13`). */
export function toChainTime(expiration: Date): string {
  return expiration.toISOString().slice(0, 19);
}

/**
 * A `TransactionStatusLookup` asking `findTransaction` about each of the ids, with the expiration when
 * known. Rejects with a request's failure when no id was found in a block and a request failed.
 */
export function transactionStatusVia(findTransaction: FindTransaction): TransactionStatusLookup {
  return async (transactionIds, expiration) => {
    const chainExpiration = expiration ? toChainTime(expiration) : undefined;
    const answers = await Promise.allSettled(
      [...new Set(transactionIds)].map((id) =>
        findTransaction(
          chainExpiration ? { transaction_id: id, expiration: chainExpiration } : { transaction_id: id }
        )
      )
    );
    const statuses = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value.status] : []));
    if (transactionOutcomeOf(statuses) === 'applied') return 'applied';
    const failure = answers.find((answer): answer is PromiseRejectedResult => answer.status === 'rejected');
    if (failure) throw failure.reason;
    return transactionOutcomeOf(statuses);
  };
}

/** The `InclusionLookup` of `lookUpStatus`: true when it answers `applied`. */
export function inclusionLookupOf(lookUpStatus: TransactionStatusLookup): InclusionLookup {
  return async (transactionIds) => (await lookUpStatus(transactionIds)) === 'applied';
}

export interface IInclusionWatch {
  /**
   * True once a scanned block includes the transaction, or the lookup made when `timeoutMs` passes first
   * finds it in one. Otherwise false when the bot scanned at least one block, or the watch is cancelled;
   * rejects when no block was scanned in time. After a scanner error, the lookup's answer stands
   * whatever was scanned, rejecting when the lookup fails.
   */
  readonly included: Promise<boolean>;
  cancel(): void;
}

/**
 * The pack types of wax's `TTransactionPackType` as their values, so this module loads without the
 * ESM-only wax.
 */
type TransactionPack = `${TTransactionPackType}`;

/**
 * The id a block lists for `transaction` signed in `pack`. hived takes a transaction signed in the
 * legacy serialization (Keychain, PeakVault, HiveAuth) re-packed as legacy, and the two ids differ
 * once the transaction serializes an asset.
 */
export function recordedTransactionId(
  transaction: { id: string; legacy_id: string },
  pack: TransactionPack
): string {
  return pack === 'legacy' ? transaction.legacy_id : transaction.id;
}

/**
 * Watches `bot`'s blocks for a transaction known by any of `transactionIds` (its HF26 and legacy ids);
 * subscribe before broadcasting. A scanner error is taken as transient: the subscription stays and the
 * next poll may still find the transaction. The bot may never scan the transaction's block, though: a
 * fresh bot starts from the head block of its first answer, which may be past it, with no error to tell,
 * and the poll after an error may leave a block out. So at the timeout `lookUpInclusion` is asked once.
 * Without a scanner error, its failure or "not in a block" leaves the answer to the blocks scanned.
 */
export function watchInclusion(
  bot: ITransactionIdObserver,
  transactionIds: readonly string[],
  timeoutMs = INCLUSION_TIMEOUT_MS,
  lookUpInclusion?: InclusionLookup
): IInclusionWatch {
  let finish: (included: boolean) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const included = new Promise<boolean>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  let scannedBlock = false;
  let scanFailed = false;
  let lastScanError: unknown;
  const subscription = bot.observe
    .onTransactionIds(...transactionIds)
    .onBlock()
    .subscribe({
      next: ({ transactions }) => {
        scannedBlock = true;
        if (transactionIds.some((id) => transactions[id] !== undefined)) finish(true);
      },
      error: (error) => {
        scanFailed = true;
        lastScanError = error;
      }
    });
  const settleFromScan = () => {
    // Without a scanned block the timeout says nothing about the transaction
    if (scannedBlock) finish(false);
    else fail(new Error(`No block scanned within ${timeoutMs} ms`, { cause: lastScanError }));
  };
  const onTimeout = () => {
    if (!lookUpInclusion) {
      settleFromScan();
      return;
    }
    const lookupDecides = scanFailed;
    lookUpInclusion(transactionIds).then(
      (found) => {
        if (found || lookupDecides) finish(found);
        else settleFromScan();
      },
      (error: unknown) => {
        if (lookupDecides) fail(new Error('Cannot look up the transaction after a scanner error', { cause: error }));
        else settleFromScan();
      }
    );
  };
  const timer = setTimeout(onTimeout, timeoutMs);
  // The first outcome settles `included`; later reports from the bot or the timer are no-ops
  const stopWatching = () => {
    clearTimeout(timer);
    subscription.unsubscribe();
  };
  included.then(stopWatching, stopWatching);
  return { included, cancel: () => finish(false) };
}

/** How often `pollInclusion` asks the node, about once a block. */
export const INCLUSION_POLL_INTERVAL_MS = 3_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Asks `lookUpInclusion` about a transaction known by any of `transactionIds` every `intervalMs`
 * until a block includes it, at most for `timeoutMs`: for a transaction another app broadcast (a
 * HiveAuth wallet app), whose block may be past before this page learns its id, so no block scan
 * can be relied on. Resolves true once found, false when not found in time; a failed lookup is
 * retried, and rejects with its failure when it is the last.
 */
export async function pollInclusion(
  lookUpInclusion: InclusionLookup,
  transactionIds: readonly string[],
  timeoutMs = INCLUSION_TIMEOUT_MS,
  intervalMs = INCLUSION_POLL_INTERVAL_MS
): Promise<boolean> {
  const lookups = Math.max(1, Math.floor(timeoutMs / intervalMs) + 1);
  for (let lookup = 1; ; lookup++) {
    try {
      if (await lookUpInclusion(transactionIds)) return true;
      if (lookup >= lookups) return false;
    } catch (error) {
      if (lookup >= lookups) throw error;
    }
    await sleep(intervalMs);
  }
}

/**
 * WorkerBee's `broadcast` rejects with this text when the node accepted the transaction but no block
 * the bot scanned before `expireInMs` included it.
 */
const LISTENER_EXPIRED_PATTERN = /broadcasted successfully, but listener has expired/;

/** WorkerBee's `broadcast` rejects with this text when a block has the transaction with other signatures. */
const SIGNATURE_MISMATCH_PATTERN = /^Transaction broadcast error: Signatures\b/;

/** The JSON-RPC method that sends a transaction, of `network_broadcast_api` or `condenser_api`. */
const BROADCAST_METHOD_PATTERN = /\.broadcast_transaction$/;

/**
 * Wax's message for a request that got no answer in time (`WaxRequestTimeoutError`, though wax's bundle
 * names it `WaxError`).
 */
const REQUEST_TIMED_OUT_PATTERN = /^Request timed out\b/;

/**
 * The message for a request that failed on the network (connection refused, reset or dropped, a CORS
 * refusal): wax's `WaxUnknownRequestError`, which its bundle can name `WaxError`, and the read client's
 * `ReadTransportError`.
 */
const NETWORK_FAILURE_PATTERN = /^Unknown request error caught\b/;

/**
 * The reads wax 1.28.8's `OnChainOperationValidator` (`performOnChainVerification`) makes before it sends
 * the transaction: the memo key-leak scan's account lookup and the account-exists check.
 */
const PRE_BROADCAST_VERIFICATION_METHODS = new Set(['database_api.find_accounts', 'rc_api.find_rc_accounts']);

function parseRequestData(data: unknown): unknown {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

/** The JSON-RPC method of the request a wax `WaxRequestError` carries, if it has one. */
function jsonRpcMethodOf(error: Error): string | undefined {
  const request: unknown = 'request' in error ? error.request : undefined;
  if (typeof request !== 'object' || request === null || !('data' in request)) return undefined;
  const payload = parseRequestData(request.data);
  if (typeof payload !== 'object' || payload === null || !('method' in payload)) return undefined;
  return typeof payload.method === 'string' ? payload.method : undefined;
}

/** True for wax's error for a request to the node that got no answer in time. */
export function isWaxRequestTimeout(error: unknown): error is Error {
  return error instanceof Error && error.name.startsWith('Wax') && REQUEST_TIMED_OUT_PATTERN.test(error.message);
}

/** True for a node request, by wax or the read client, that failed on the network before any answer. */
export function isNodeNetworkFailure(error: unknown): error is Error {
  return (
    error instanceof Error &&
    (error.name.startsWith('Wax') || error.name === 'ReadTransportError') &&
    NETWORK_FAILURE_PATTERN.test(error.message)
  );
}

const MAX_CAUSE_DEPTH = 5;

/**
 * The name webpack's and Turbopack's runtimes give the error of a script chunk that could not be
 * loaded, as `findChunkLoadError` of `@hive/ui` reads it; this module loads without the app's aliases.
 */
const CHUNK_LOAD_ERROR_NAME = 'ChunkLoadError';

/**
 * `error` or, a few levels deep, its `cause` that `matches`: a signer that wraps the failure of a node
 * read (hb-auth's unlock checks the key against the account) keeps it as the cause.
 */
function findInCauses(error: unknown, matches: (candidate: Error) => boolean): Error | undefined {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    const { cause } = current;
    if (matches(current)) return current;
    current = cause;
  }
  return undefined;
}

/** Wax's request timeout that is `error` or, a few levels deep, its `cause`. */
export function findWaxRequestTimeout(error: unknown): Error | undefined {
  return findInCauses(error, isWaxRequestTimeout);
}

/** A node request's network failure that is `error` or, a few levels deep, its `cause`. */
export function findNodeNetworkFailure(error: unknown): Error | undefined {
  return findInCauses(error, isNodeNetworkFailure);
}

/**
 * True for a request timeout or network failure on the broadcast path that may have come after the
 * node took the transaction: the `broadcast_transaction` request itself, or a read of the block scanner
 * watching for it. A request that never got an answer may still have reached the node. Only a failure
 * of one of wax's pre-broadcast verification reads proves nothing was sent; one whose request method
 * cannot be read counts as possibly sent, so the user checks before retrying.
 */
function isUnconfirmedRequestFailure(error: Error): boolean {
  if (!isWaxRequestTimeout(error) && !isNodeNetworkFailure(error)) return false;
  const method = jsonRpcMethodOf(error);
  return method === undefined || !PRE_BROADCAST_VERIFICATION_METHODS.has(method);
}

/**
 * True for the failure of one of wax's verification reads, made before it sends the transaction: it shows
 * nothing was sent.
 */
export function isPreBroadcastReadFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const method = jsonRpcMethodOf(error);
  return method !== undefined && PRE_BROADCAST_VERIFICATION_METHODS.has(method);
}

/**
 * A broadcast that may still apply: the node accepted it but no block was seen to include it in time,
 * or a request timed out or failed on the network after the transaction may have reached the node.
 */
export class TransactionNotConfirmedError extends Error {
  readonly transactionId: string;
  /** The transaction's expiration, when known: until then a block may still include it. */
  readonly expiration?: Date;

  constructor(transactionId: string, cause?: unknown, expiration?: Date) {
    super(`Transaction ${transactionId} was broadcast but not seen in a block in time`, { cause });
    this.name = 'TransactionNotConfirmedError';
    this.transactionId = transactionId;
    this.expiration = expiration;
  }
}

/**
 * `error` as a `TransactionNotConfirmedError` when it is WorkerBee's expired-listener rejection, a
 * request timeout or network failure other than of a pre-broadcast verification read, or a chunk load
 * failure, else as is. A chunk load failure carries no request to tell when it happened: the failover
 * chain loads code on a read's first failure, which may be a read of the block scanner after the node
 * took the transaction, so it counts as possibly sent. `expiration` is the transaction's, when known.
 */
export function toNotConfirmedError(error: unknown, transactionId: string, expiration?: Date): unknown {
  return error instanceof Error &&
    (LISTENER_EXPIRED_PATTERN.test(error.message) ||
      isUnconfirmedRequestFailure(error) ||
      findInCauses(error, (candidate) => candidate.name === CHUNK_LOAD_ERROR_NAME) !== undefined)
    ? new TransactionNotConfirmedError(transactionId, error, expiration)
    : error;
}

/**
 * The rejection of WorkerBee's `broadcast` as a `TransactionNotConfirmedError` when the transaction may
 * have reached the node: as `toNotConfirmedError` takes it, or when it is WorkerBee's own error
 * (`isWorkerBeeError`; this module loads without the ESM-only WorkerBee). `broadcast` sends the
 * transaction while its block scanner runs and rejects with the scanner's first error, such as a
 * collector WorkerBee could not set up after a failed read, whether or not the node took the transaction.
 */
export function toObservedBroadcastError(
  error: unknown,
  transactionId: string,
  isWorkerBeeError: (error: unknown) => boolean,
  expiration?: Date
): unknown {
  return isWorkerBeeError(error)
    ? new TransactionNotConfirmedError(transactionId, error, expiration)
    : toNotConfirmedError(error, transactionId, expiration);
}

/**
 * True for a rejection of WorkerBee's `broadcast` that `toObservedBroadcastError` takes as not confirmed
 * because the block scanner did not see the transaction, so a block may have it all the same. False for a
 * failure of the broadcast request itself, and for a signature mismatch, which the scanner did see.
 */
export function isMissedConfirmation(error: unknown, isWorkerBeeError: (error: unknown) => boolean): boolean {
  return (
    error instanceof Error &&
    !SIGNATURE_MISMATCH_PATTERN.test(error.message) &&
    !BROADCAST_METHOD_PATTERN.test(jsonRpcMethodOf(error) ?? '') &&
    toObservedBroadcastError(error, '', isWorkerBeeError) instanceof TransactionNotConfirmedError
  );
}
