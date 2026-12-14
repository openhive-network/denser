import type { TransactionOutcome, TransactionStatusLookup } from './transaction-inclusion';

/** How often a broadcast that may still apply is looked up, until the chain tells how it settled. */
const SETTLE_POLL_INTERVAL_MS = 20_000;

/**
 * How long past its expiration a broadcast is looked up before its outcome is reported unknown: the block
 * past the expiration turns irreversible within about a minute, when the chain answers `expired`.
 */
const SETTLE_GIVE_UP_MS = 5 * 60_000;

/**
 * How long past its expiration a record is kept when the chain never told how it settled. Long past any
 * expiration hived accepts: the transaction can no longer apply.
 */
const RECORD_RETENTION_MS = 24 * 60 * 60_000;

/** A broadcast that may still apply: recorded before its request went out, until the chain tells how it settled. */
export interface IUnconfirmedBroadcast {
  /** The id the user is shown, the one a block lists for it. */
  transactionId: string;
  /** Its HF26 and legacy ids, to look it up by. */
  transactionIds: readonly string[];
  /** Its operations, serialized: a resend of the same operations serializes the same. */
  operations: string;
  /** Past this, no block can include it. */
  expiration: Date;
}

/** Where an account's broadcasts that may still apply are recorded, seen by every tab of the app. */
export interface IBroadcastRecordStore {
  read(account: string): IUnconfirmedBroadcast[];
  write(account: string, broadcasts: readonly IUnconfirmedBroadcast[]): void;
}

/** `may_still_apply` while the chain cannot tell; `applied` once a block was found to include it. */
export type EarlierBroadcastState = 'may_still_apply' | 'applied';

/**
 * Refuses, before anything is signed, a transaction with the same operations as an earlier broadcast that
 * may still apply (`may_still_apply`, of which this page does not hold the signed transaction to send
 * again) or turned out applied (`applied`): signing them anew could apply them twice. After `applied`,
 * the same operations are sent when submitted again.
 */
export class EarlierBroadcastPendingError extends Error {
  constructor(
    readonly transactionId: string,
    readonly state: EarlierBroadcastState,
    readonly expiration: Date,
    cause?: unknown
  ) {
    const outcome = state === 'applied' ? 'applied' : 'may still apply';
    super(`An identical transaction ${transactionId} was sent earlier and ${outcome}`, { cause });
    this.name = 'EarlierBroadcastPendingError';
  }
}

/**
 * How a broadcast that may still apply settled: `applied` once a block was found to include it, `expired`
 * when the chain answered that it expired without any block including it, `unknown` when the chain no
 * longer tells or could not be asked until well past its expiration.
 */
export type BroadcastSettlement = 'applied' | 'expired' | 'unknown';

/** With `unknown`, `failure` is the failure of the last lookup, if it failed. */
export type BroadcastSettledListener = (
  broadcast: IUnconfirmedBroadcast,
  settlement: BroadcastSettlement,
  failure?: unknown
) => void;

export interface ISettleClock {
  now: () => number;
  /** Resolves after `ms` milliseconds. */
  wait: (ms: number) => Promise<void>;
}

const REAL_CLOCK: ISettleClock = {
  now: () => Date.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
};

/** A recorded broadcast that may still apply, with the signed transaction this page holds of it. */
export interface IHeldBroadcast<TSigned> {
  broadcast: IUnconfirmedBroadcast;
  signed: TSigned;
}

/** One request sending a recorded broadcast: tells the record how it ended. */
export interface IBroadcastAttempt {
  /** The node accepted it (or, for one confirmed so, a block included it): the record is dropped. */
  succeeded(): void;
  /** It failed once the request may have gone out: the record is kept, and followed until it settles. */
  failed(): void;
  /** It failed before the request went out: the record is dropped, unless an earlier request sent it. */
  notSent(): void;
}

const NO_FAILURE = Symbol('no failure');

/**
 * The broadcasts of the signed-in accounts that may still apply, recorded in `store` before their request
 * goes out, so every tab of the app sees them, and the signed transactions of those this page sent, held
 * in its memory only. A failed one is looked up every `SETTLE_POLL_INTERVAL_MS` until the chain tells
 * how it settled, which `onSettled` is told, unless `checkResend` found it out first.
 */
export class UnconfirmedBroadcasts<TSigned> {
  /** By `heldKey`: this page's signed transactions of its recorded broadcasts. */
  private readonly held = new Map<string, TSigned>();
  private readonly settling = new Set<string>();

  constructor(
    private readonly lookUpStatus: TransactionStatusLookup,
    private readonly onSettled: BroadcastSettledListener,
    private readonly store: IBroadcastRecordStore,
    private readonly clock: ISettleClock = REAL_CLOCK
  ) {}

  /** Records `broadcast` of `account`, signed as `signed`, before its request goes out. */
  record(account: string, broadcast: IUnconfirmedBroadcast, signed: TSigned): IBroadcastAttempt {
    const recorded = this.recorded(account);
    const sentEarlier = recorded.some(({ transactionId }) => transactionId === broadcast.transactionId);
    if (!sentEarlier) this.store.write(account, [...recorded, broadcast]);
    this.held.set(heldKey(account, broadcast.transactionId), signed);
    return {
      succeeded: () => this.forget(account, broadcast.transactionId),
      failed: () => this.follow(account, broadcast),
      notSent: () => {
        if (!sentEarlier) this.forget(account, broadcast.transactionId);
      }
    };
  }

  /**
   * Resolves undefined when `operations` were not sent in a broadcast of `account` that may still apply,
   * or every such broadcast can no longer apply (and is forgotten). Otherwise asks the chain about it:
   * when it applied, forgets it and rejects with `EarlierBroadcastPendingError` `applied`; when it may
   * still apply, resolves with the signed transaction to send again if this page holds it and it has not
   * expired, else rejects with `may_still_apply`, with the lookup's failure as `cause`.
   */
  async checkResend(account: string, operations: string): Promise<IHeldBroadcast<TSigned> | undefined> {
    for (const earlier of this.recorded(account).filter((broadcast) => broadcast.operations === operations)) {
      const { outcome, failure } = await this.lookUp(earlier);
      if (outcome === 'applied') {
        this.forget(account, earlier.transactionId);
        throw new EarlierBroadcastPendingError(earlier.transactionId, 'applied', earlier.expiration);
      }
      if (outcome === 'expired' || outcome === 'too_old') {
        this.forget(account, earlier.transactionId);
        continue;
      }
      // Settled meanwhile, here or in another tab
      if (!this.isRecorded(account, earlier.transactionId)) continue;
      const signed = this.held.get(heldKey(account, earlier.transactionId));
      if (signed !== undefined && this.clock.now() < earlier.expiration.getTime()) {
        return { broadcast: earlier, signed };
      }
      throw new EarlierBroadcastPendingError(
        earlier.transactionId,
        'may_still_apply',
        earlier.expiration,
        failure === NO_FAILURE ? undefined : failure
      );
    }
    return undefined;
  }

  private follow(account: string, broadcast: IUnconfirmedBroadcast): void {
    const key = heldKey(account, broadcast.transactionId);
    if (this.settling.has(key)) return;
    this.settling.add(key);
    void this.settle(account, broadcast).finally(() => this.settling.delete(key));
  }

  /**
   * Looks `broadcast` up every poll interval, the first one after a wait, until the chain tells how it
   * settled, then forgets it and tells `onSettled`. Past its expiration plus `SETTLE_GIVE_UP_MS` the outcome
   * is told unknown, and the record is kept for `checkResend` to ask again. A lookup failure before then is
   * retried at the next.
   */
  private async settle(account: string, broadcast: IUnconfirmedBroadcast): Promise<void> {
    const giveUpAt = broadcast.expiration.getTime() + SETTLE_GIVE_UP_MS;
    for (;;) {
      await this.clock.wait(SETTLE_POLL_INTERVAL_MS);
      if (!this.isRecorded(account, broadcast.transactionId)) return;
      const { outcome, failure } = await this.lookUp(broadcast);
      // `checkResend` or another tab found out meanwhile
      if (!this.isRecorded(account, broadcast.transactionId)) return;
      const settlement = settlementOf(outcome);
      if (settlement) {
        this.forget(account, broadcast.transactionId);
        this.onSettled(broadcast, settlement);
        return;
      }
      if (this.clock.now() >= giveUpAt) {
        this.held.delete(heldKey(account, broadcast.transactionId));
        this.onSettled(broadcast, 'unknown', failure === NO_FAILURE ? undefined : failure);
        return;
      }
    }
  }

  /** The chain's outcome for `broadcast`; `may_still_apply`, with the failure, when it cannot be asked. */
  private async lookUp(
    broadcast: IUnconfirmedBroadcast
  ): Promise<{ outcome: TransactionOutcome; failure: unknown }> {
    try {
      return { outcome: await this.lookUpStatus(broadcast.transactionIds, broadcast.expiration), failure: NO_FAILURE };
    } catch (error) {
      return { outcome: 'may_still_apply', failure: error };
    }
  }

  /** `account`'s records, without those kept past `RECORD_RETENTION_MS`. */
  private recorded(account: string): IUnconfirmedBroadcast[] {
    const oldest = this.clock.now() - RECORD_RETENTION_MS;
    return this.store.read(account).filter(({ expiration }) => expiration.getTime() > oldest);
  }

  private isRecorded(account: string, transactionId: string): boolean {
    return this.recorded(account).some((broadcast) => broadcast.transactionId === transactionId);
  }

  private forget(account: string, transactionId: string): void {
    this.held.delete(heldKey(account, transactionId));
    const recorded = this.recorded(account);
    const remaining = recorded.filter((broadcast) => broadcast.transactionId !== transactionId);
    if (remaining.length !== recorded.length || recorded.length !== this.store.read(account).length) {
      this.store.write(account, remaining);
    }
  }
}

function heldKey(account: string, transactionId: string): string {
  return `${account}/${transactionId}`;
}

function settlementOf(outcome: TransactionOutcome): BroadcastSettlement | undefined {
  if (outcome === 'applied') return 'applied';
  if (outcome === 'expired') return 'expired';
  if (outcome === 'too_old') return 'unknown';
  return undefined;
}
