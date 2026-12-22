import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ownerChangeNotice, recoveryPeriodMs, typedOwnerKey } from './owner-change.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIOD_MS = 30 * DAY_MS;
const NOW = new Date('2026-12-22T12:00:00Z');
const OLD_OWNER_KEY = 'STM6OldOwnerKey';
const OTHER_KEY = 'STM7AnotherKey';

const entry = (lastValidTime: string, keyAuths: [string, number][], weightThreshold = 1) => ({
  account: 'alice',
  id: 1,
  last_valid_time: lastValidTime,
  previous_owner_authority: { account_auths: [], key_auths: keyAuths, weight_threshold: weightThreshold }
});

const notice = (history: ReturnType<typeof entry>[], typedKey: string) =>
  ownerChangeNotice({ account: 'alice', recoveryAccount: 'hive.recovery', history, periodMs: PERIOD_MS, typedKey, now: NOW });

describe('ownerChangeNotice', () => {
  it('names the replaced owner key when it alone meets the threshold, with its deadline', () => {
    assert.deepEqual(notice([entry('2026-12-19T12:00:00', [[OLD_OWNER_KEY, 1]])], OLD_OWNER_KEY), {
      account: 'alice',
      recoveryAccount: 'hive.recovery',
      kind: 'replaced-key',
      change: { replacedAt: new Date('2026-12-19T12:00:00Z'), recoverableUntil: new Date('2027-01-18T12:00:00Z') }
    });
  });

  it('does not take a key whose weight alone is below the threshold as the replaced owner key', () => {
    const history = [entry('2026-12-19T12:00:00', [[OLD_OWNER_KEY, 1], [OTHER_KEY, 1]], 2)];
    assert.equal(notice(history, OLD_OWNER_KEY)?.kind, 'changed');
  });

  it('lists every recoverable change, oldest first, for a key the history does not hold', () => {
    const history = [entry('2026-12-20T08:00:00', [[OTHER_KEY, 1]]), entry('2026-12-01T08:00:00', [[OLD_OWNER_KEY, 1]])];
    assert.deepEqual(notice(history, 'STM5PostingKey'), {
      account: 'alice',
      recoveryAccount: 'hive.recovery',
      kind: 'changed',
      changes: [
        { replacedAt: new Date('2026-12-01T08:00:00Z'), recoverableUntil: new Date('2026-12-31T08:00:00Z') },
        { replacedAt: new Date('2026-12-20T08:00:00Z'), recoverableUntil: new Date('2027-01-19T08:00:00Z') }
      ]
    });
  });

  it('names the latest of several entries the key proves', () => {
    const history = [
      entry('2026-12-21T08:00:00', [[OLD_OWNER_KEY, 1]]),
      entry('2026-12-02T08:00:00', [[OLD_OWNER_KEY, 1]])
    ];
    const found = notice(history, OLD_OWNER_KEY);
    assert.equal(found?.kind, 'replaced-key');
    assert.deepEqual(found?.kind === 'replaced-key' && found.change.replacedAt, new Date('2026-12-21T08:00:00Z'));
  });

  it('gives no notice without an entry, nor for an entry past its recovery period', () => {
    assert.equal(notice([], OLD_OWNER_KEY), null);
    assert.equal(notice([entry('2026-11-20T08:00:00', [[OLD_OWNER_KEY, 1]])], OLD_OWNER_KEY), null);
  });
});

describe('recoveryPeriodMs', () => {
  it("reads get_config's microseconds, as a number or a string", () => {
    assert.equal(recoveryPeriodMs(2592000000000), PERIOD_MS);
    assert.equal(recoveryPeriodMs('2592000000000'), PERIOD_MS);
  });

  it('refuses a value that is no positive duration', () => {
    assert.throws(() => recoveryPeriodMs('soon'), RangeError);
    assert.throws(() => recoveryPeriodMs(0), RangeError);
  });
});

describe('typedOwnerKey', () => {
  const derivations: string[] = [];
  const derivation = {
    publicKeyOf: (wif: string) => {
      if (!wif.startsWith('5')) throw new Error('not a private key');
      return `public-of-${wif}`;
    },
    ownerKeyFromPassword: (account: string, password: string) => {
      derivations.push(password);
      return `owner-of-${account}-${password}`;
    }
  };

  it('takes the public key of a private key, deriving nothing', () => {
    assert.equal(typedOwnerKey('alice', '5PrivateKey', derivation), 'public-of-5PrivateKey');
    assert.deepEqual(derivations, []);
  });

  it('derives the owner key of text that is not a private key, as the master password', () => {
    assert.equal(typedOwnerKey('alice', 'P5MasterPassword', derivation), 'owner-of-alice-P5MasterPassword');
    assert.deepEqual(derivations, ['P5MasterPassword']);
  });
});
