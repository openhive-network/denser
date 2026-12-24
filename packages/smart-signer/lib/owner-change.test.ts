import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { confirmsRecoveryPeriod, ownerChangeNotice, typedOwnerKey } from './owner-change.ts';

const NOW = new Date('2026-12-22T12:00:00Z');
const OLD_OWNER_KEY = 'STM6OldOwnerKey';
const OTHER_KEY = 'STM7AnotherKey';

const entry = (lastValidTime: string, keyAuths: [string, number][], weightThreshold = 1) => ({
  account: 'alice',
  id: 1,
  last_valid_time: lastValidTime,
  previous_owner_authority: { account_auths: [], key_auths: keyAuths, weight_threshold: weightThreshold }
});

const notice = (history: ReturnType<typeof entry>[], typedKey: string, periodConfirmed = true) =>
  ownerChangeNotice({ account: 'alice', recoveryAccount: 'hive.recovery', history, periodConfirmed, typedKey, now: NOW });

const replacedTimes = (found: ReturnType<typeof notice>) =>
  found?.kind === 'changed' ? found.changes.map(({ replacedAt }) => replacedAt.toISOString()) : found;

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

  it('leaves out entries whose time lies in the future or is no chain time', () => {
    const valid = entry('2026-12-10T08:00:00', [[OTHER_KEY, 1]]);
    const invalid = [
      entry('2026-12-23T08:00:00', [[OTHER_KEY, 1]]),
      entry('2099-01-01T00:00:00', [[OTHER_KEY, 1]]),
      entry('yesterday', [[OTHER_KEY, 1]]),
      entry('2026-12-20T08:00:00+05:00', [[OTHER_KEY, 1]]),
      entry('2026-12-20', [[OTHER_KEY, 1]]),
      entry('2026-13-40T08:00:00', [[OTHER_KEY, 1]]),
      { ...entry('', [[OTHER_KEY, 1]]), last_valid_time: 1766400000 as unknown as string }
    ];
    assert.deepEqual(replacedTimes(notice([...invalid, valid], 'STM5PostingKey')), ['2026-12-10T08:00:00.000Z']);
    assert.equal(notice(invalid, 'STM5PostingKey'), null);
  });

  it('does not take a future entry as the replaced owner key', () => {
    assert.equal(notice([entry('2026-12-25T08:00:00', [[OLD_OWNER_KEY, 1]])], OLD_OWNER_KEY), null);
  });

  it('names at most the latest three changes', () => {
    const history = ['01', '05', '09', '13', '17'].map((day) => entry(`2026-12-${day}T08:00:00`, [[OTHER_KEY, 1]]));
    assert.deepEqual(replacedTimes(notice(history, 'STM5PostingKey')), [
      '2026-12-09T08:00:00.000Z',
      '2026-12-13T08:00:00.000Z',
      '2026-12-17T08:00:00.000Z'
    ]);
  });

  it("gives no deadline when the node's recovery period is not the chain's, still reckoning with the chain's", () => {
    const history = [entry('2026-12-19T12:00:00', [[OLD_OWNER_KEY, 1]]), entry('2026-11-20T08:00:00', [[OTHER_KEY, 1]])];
    assert.deepEqual(notice(history, OLD_OWNER_KEY, false), {
      account: 'alice',
      recoveryAccount: 'hive.recovery',
      kind: 'replaced-key',
      change: { replacedAt: new Date('2026-12-19T12:00:00Z'), recoverableUntil: null }
    });
  });
});

describe('confirmsRecoveryPeriod', () => {
  it("confirms get_config's microseconds of 30 days, as a number or a string", () => {
    assert.equal(confirmsRecoveryPeriod(2592000000000), true);
    assert.equal(confirmsRecoveryPeriod('2592000000000'), true);
  });

  it('does not confirm another period, nor a value that is no number', () => {
    for (const value of [86400000000, 25920000000000, 2592000000001, 0, -2592000000000, 'soon', '', null, undefined, {}]) {
      assert.equal(confirmsRecoveryPeriod(value), false, String(value));
    }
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
