import { describe, it } from 'mocha';
import { expect } from 'chai';
import {
  type BroadcastSettlement,
  EarlierBroadcastPendingError,
  type IBroadcastRecordStore,
  type IUnconfirmedBroadcast,
  UnconfirmedBroadcasts
} from './unconfirmed-broadcasts';
import type { TransactionOutcome } from './transaction-inclusion';

/** The registry's interval between lookups of a broadcast it settles. */
const SETTLE_POLL_INTERVAL_MS = 20_000;
const START = Date.parse('2026-11-07T02:00:00Z');
const EXPIRATION = new Date(START + 10 * 60_000);
const ACCOUNT = 'alice';
const TRANSFER = JSON.stringify([{ transfer_operation: { from: 'alice', to: 'bob', amount: '1.000 HIVE' } }]);
const OTHER_TRANSFER = JSON.stringify([
  { transfer_operation: { from: 'alice', to: 'carol', amount: '1.000 HIVE' } }
]);
const SENT: IUnconfirmedBroadcast = {
  transactionId: 'legacy1',
  transactionIds: ['hf26', 'legacy1'],
  operations: TRANSFER,
  expiration: EXPIRATION
};
const SIGNED = { signed: 'transaction legacy1' };

type Lookup = (ids: readonly string[], expiration?: Date) => Promise<TransactionOutcome>;

/** Storage shared by the registries of one test, as the tabs of an app share local storage. */
class MemoryStore implements IBroadcastRecordStore {
  readonly items = new Map<string, readonly IUnconfirmedBroadcast[]>();
  read(account: string) {
    return [...(this.items.get(account) ?? [])];
  }
  write(account: string, broadcasts: readonly IUnconfirmedBroadcast[]) {
    this.items.set(account, [...broadcasts]);
  }
}

/**
 * A registry on a clock the test moves, with the lookup's calls and the settlements recorded. Its waits
 * never end unless `advance` is true: then each wait moves the clock on.
 */
function setUp(lookUp: Lookup, { advance = false, store = new MemoryStore() } = {}) {
  const clock = { now: START };
  const lookups: { ids: readonly string[]; expiration?: Date }[] = [];
  const lookupTimes: number[] = [];
  const settlements: { transactionId: string; settlement: BroadcastSettlement; failure?: unknown }[] = [];
  let settled: () => void = () => undefined;
  const allSettled = new Promise<void>((resolve) => (settled = resolve));
  const broadcasts = new UnconfirmedBroadcasts<typeof SIGNED>(
    (ids, expiration) => {
      lookups.push({ ids, expiration });
      lookupTimes.push(clock.now);
      return lookUp(ids, expiration);
    },
    ({ transactionId }, settlement, failure) => {
      settlements.push({ transactionId, settlement, failure });
      settled();
    },
    store,
    {
      now: () => clock.now,
      wait: (ms) =>
        advance
          ? Promise.resolve().then(() => {
              clock.now += ms;
            })
          : new Promise(() => undefined)
    }
  );
  return { broadcasts, store, clock, lookups, lookupTimes, settlements, allSettled };
}

/** `setUp` with the transfer sent and failed after its request went out. */
function setUpFailed(lookUp: Lookup, options: { advance?: boolean; store?: MemoryStore } = {}) {
  const registry = setUp(lookUp, options);
  registry.broadcasts.record(ACCOUNT, SENT, SIGNED).failed();
  return registry;
}

async function rejectionOf(check: Promise<unknown>): Promise<EarlierBroadcastPendingError> {
  try {
    await check;
  } catch (error) {
    if (error instanceof EarlierBroadcastPendingError) return error;
    throw error;
  }
  return expect.fail('the resend was not refused');
}

const answer = (outcome: TransactionOutcome) => async () => outcome;

describe('UnconfirmedBroadcasts', () => {
  describe('the record', () => {
    it('is written before the request goes out, and dropped when the request succeeds', () => {
      const { broadcasts, store } = setUp(answer('may_still_apply'));
      const attempt = broadcasts.record(ACCOUNT, SENT, SIGNED);
      expect(store.read(ACCOUNT)).to.deep.equal([SENT]);
      attempt.succeeded();
      expect(store.read(ACCOUNT)).to.deep.equal([]);
    });

    it('is kept when the request fails once it may have gone out, and dropped when it was not sent', () => {
      const { broadcasts, store } = setUp(answer('may_still_apply'));
      broadcasts.record(ACCOUNT, SENT, SIGNED).failed();
      expect(store.read(ACCOUNT)).to.deep.equal([SENT]);
      const other = { ...SENT, transactionId: 'other', operations: OTHER_TRANSFER };
      broadcasts.record(ACCOUNT, other, SIGNED).notSent();
      expect(store.read(ACCOUNT)).to.deep.equal([SENT]);
    });

    it('is kept when a resend of it fails before going out: the first request may have reached a node', () => {
      const { broadcasts, store } = setUpFailed(answer('may_still_apply'));
      broadcasts.record(ACCOUNT, SENT, SIGNED).notSent();
      expect(store.read(ACCOUNT)).to.deep.equal([SENT]);
    });

    it("is the signed-in account's only", async () => {
      const { broadcasts, lookups } = setUpFailed(answer('may_still_apply'));
      expect(await broadcasts.checkResend('bob', TRANSFER)).to.equal(undefined);
      expect(lookups).to.deep.equal([]);
    });
  });

  describe('a resend of the same operations', () => {
    it('in the page holding the signed transaction, is that transaction, while it may still apply', async () => {
      const { broadcasts, clock, lookups } = setUpFailed(answer('may_still_apply'));
      clock.now = START + 5 * 60_000;
      expect(await broadcasts.checkResend(ACCOUNT, TRANSFER)).to.deep.equal({ broadcast: SENT, signed: SIGNED });
      expect(lookups).to.deep.equal([{ ids: ['hf26', 'legacy1'], expiration: EXPIRATION }]);
    });

    it('after a reload or in another tab, is refused while it may still apply', async () => {
      const store = new MemoryStore();
      setUpFailed(answer('may_still_apply'), { store });
      const { broadcasts: reloaded } = setUp(answer('may_still_apply'), { store });
      const error = await rejectionOf(reloaded.checkResend(ACCOUNT, TRANSFER));
      expect(error.state).to.equal('may_still_apply');
      expect(error.transactionId).to.equal('legacy1');
      expect(error.expiration).to.deep.equal(EXPIRATION);
    });

    it('is refused past the expiration until the chain says it can no longer apply', async () => {
      const { broadcasts, clock } = setUpFailed(answer('may_still_apply'));
      clock.now = EXPIRATION.getTime() + 1_000;
      expect((await rejectionOf(broadcasts.checkResend(ACCOUNT, TRANSFER))).state).to.equal('may_still_apply');
    });

    it('is refused when the server cannot tell, keeping its failure as the cause', async () => {
      const failure = new Error('Status: 503');
      const store = new MemoryStore();
      setUpFailed(answer('may_still_apply'), { store });
      const { broadcasts } = setUp(async () => Promise.reject(failure), { store });
      const error = await rejectionOf(broadcasts.checkResend(ACCOUNT, TRANSFER));
      expect(error.state).to.equal('may_still_apply');
      expect(error.cause).to.equal(failure);
    });

    it('is refused as applied once the chain finds it in a block, then let through', async () => {
      const { broadcasts, store } = setUpFailed(answer('applied'));
      expect((await rejectionOf(broadcasts.checkResend(ACCOUNT, TRANSFER))).state).to.equal('applied');
      expect(store.read(ACCOUNT)).to.deep.equal([]);
      expect(await broadcasts.checkResend(ACCOUNT, TRANSFER)).to.equal(undefined);
    });

    for (const outcome of ['expired', 'too_old'] as const) {
      it(`is signed anew once the chain answers ${outcome}`, async () => {
        const { broadcasts, store } = setUpFailed(answer(outcome));
        expect(await broadcasts.checkResend(ACCOUNT, TRANSFER)).to.equal(undefined);
        expect(store.read(ACCOUNT)).to.deep.equal([]);
      });
    }

    it('lets other operations through without asking the server', async () => {
      const { broadcasts, lookups } = setUpFailed(answer('may_still_apply'));
      expect(await broadcasts.checkResend(ACCOUNT, OTHER_TRANSFER)).to.equal(undefined);
      expect(lookups).to.deep.equal([]);
    });

    it('forgets a record kept a day past its expiration', async () => {
      const { broadcasts, clock, lookups } = setUpFailed(answer('may_still_apply'));
      clock.now = EXPIRATION.getTime() + 24 * 60 * 60_000 + 1;
      expect(await broadcasts.checkResend(ACCOUNT, TRANSFER)).to.equal(undefined);
      expect(lookups).to.deep.equal([]);
    });
  });

  describe('settling', () => {
    it('reports it applied once a lookup finds it in a block, and stops looking it up', async () => {
      const { broadcasts, lookupTimes, settlements, allSettled } = setUpFailed(
        async () => (lookupTimes.length === 3 ? 'applied' : 'may_still_apply'),
        { advance: true }
      );
      await allSettled;
      expect(settlements).to.deep.equal([{ transactionId: 'legacy1', settlement: 'applied', failure: undefined }]);
      expect(lookupTimes).to.deep.equal([1, 2, 3].map((n) => START + n * SETTLE_POLL_INTERVAL_MS));
      expect(await broadcasts.checkResend(ACCOUNT, TRANSFER)).to.equal(undefined);
    });

    it('reports it expired only once the chain answers expired, however long past its expiration', async () => {
      const afterExpiration = EXPIRATION.getTime() + 60_000;
      const { broadcasts, clock, settlements, allSettled } = setUpFailed(
        async () => (clock.now >= afterExpiration ? 'expired' : 'may_still_apply'),
        { advance: true }
      );
      await allSettled;
      expect(settlements).to.deep.equal([{ transactionId: 'legacy1', settlement: 'expired', failure: undefined }]);
      expect(clock.now).to.be.at.least(afterExpiration);
      expect(await broadcasts.checkResend(ACCOUNT, TRANSFER)).to.equal(undefined);
    });

    it('reports a transaction too old to tell as unknown', async () => {
      const { settlements, allSettled } = setUpFailed(answer('too_old'), { advance: true });
      await allSettled;
      expect(settlements).to.deep.equal([{ transactionId: 'legacy1', settlement: 'unknown', failure: undefined }]);
    });

    it('keeps looking it up through failures, then reports unknown and keeps holding the operations back', async () => {
      const failure = new Error('Status: 503');
      const { broadcasts, clock, settlements, allSettled } = setUpFailed(async () => Promise.reject(failure), {
        advance: true
      });
      await allSettled;
      expect(settlements).to.deep.equal([{ transactionId: 'legacy1', settlement: 'unknown', failure }]);
      expect(clock.now).to.be.at.least(EXPIRATION.getTime() + 5 * 60_000);
      expect((await rejectionOf(broadcasts.checkResend(ACCOUNT, TRANSFER))).state).to.equal('may_still_apply');
    });

    it('stays silent once a resend check found it applied while it waited', async () => {
      let releaseWait: () => void = () => undefined;
      let lookups = 0;
      const settlements: BroadcastSettlement[] = [];
      const broadcasts = new UnconfirmedBroadcasts(
        async () => {
          lookups += 1;
          return 'applied';
        },
        (_broadcast, settlement) => settlements.push(settlement),
        new MemoryStore(),
        { now: () => START, wait: () => new Promise((resolve) => (releaseWait = resolve)) }
      );
      broadcasts.record(ACCOUNT, SENT, SIGNED).failed();
      expect((await rejectionOf(broadcasts.checkResend(ACCOUNT, TRANSFER))).state).to.equal('applied');
      releaseWait();
      await new Promise((resolve) => setImmediate(resolve));
      expect(lookups).to.equal(1);
      expect(settlements).to.deep.equal([]);
    });

    it('follows a broadcast once, however many of its requests failed', async () => {
      const { broadcasts, lookupTimes, allSettled } = setUpFailed(
        async () => (lookupTimes.length === 2 ? 'applied' : 'may_still_apply'),
        { advance: true }
      );
      broadcasts.record(ACCOUNT, SENT, SIGNED).failed();
      await allSettled;
      expect(lookupTimes).to.have.length(2);
    });
  });
});
