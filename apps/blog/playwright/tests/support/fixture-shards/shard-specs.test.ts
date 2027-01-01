import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import {
  extraWorkFromEnv,
  I18N_LAYOUT_SPECS,
  listSpecs,
  readDurations,
  shardFromEnv,
  specsForShard,
  type IExtraWork
} from './shard-specs.ts';

const FIXTURE_DIR = path.join(import.meta.dirname, '..', '..', 'fixture');
const DURATIONS_FILE = path.join(import.meta.dirname, 'durations.json');

void describe('shardFromEnv', () => {
  void it('runs unsharded without the variables or with a total of 1', () => {
    assert.equal(shardFromEnv(undefined, undefined), undefined);
    assert.equal(shardFromEnv('1', '1'), undefined);
  });

  void it('runs unsharded in a GitLab job without parallel: (CI_NODE_TOTAL=1, no index)', () => {
    assert.equal(shardFromEnv(undefined, '1'), undefined);
  });

  void it('reads GitLab parallel variables', () => {
    assert.deepEqual(shardFromEnv('3', '4'), { current: 3, total: 4 });
  });

  void it('refuses a value that is not a shard', () => {
    assert.throws(() => shardFromEnv('0', '4'), /not a shard/);
    assert.throws(() => shardFromEnv('5', '4'), /not a shard/);
    assert.throws(() => shardFromEnv('1', undefined), /not a shard/);
    assert.throws(() => shardFromEnv('x', '4'), /not a shard/);
  });
});

void describe('extraWorkFromEnv', () => {
  void it('is none without the variables', () => {
    assert.deepEqual(extraWorkFromEnv(undefined, undefined), { first: 0, last: 0 });
  });

  void it('reads the seconds of the first and the last shard', () => {
    assert.deepEqual(extraWorkFromEnv('40', '70.5'), { first: 40, last: 70.5 });
  });

  void it('refuses a value that is not a number of seconds', () => {
    assert.throws(() => extraWorkFromEnv('', undefined), /FIRST_SHARD_EXTRA_S= is not a number/);
    assert.throws(() => extraWorkFromEnv('40', '-1'), /LAST_SHARD_EXTRA_S=-1 is not a number/);
    assert.throws(() => extraWorkFromEnv('40s', '70'), /not a number of seconds/);
  });
});

void describe('specsForShard', () => {
  const shards = (specs: string[], durations: Record<string, number>, total: number, extra?: IExtraWork) =>
    Array.from({ length: total }, (_, i) =>
      specsForShard(specs, durations, { current: i + 1, total }, extra)
    );

  void it('balances by duration, not by file count', () => {
    const durations = { 'a.spec.ts': 60, 'b.spec.ts': 20, 'c.spec.ts': 20, 'd.spec.ts': 20 };

    assert.deepEqual(shards(Object.keys(durations), durations, 2), [
      ['a.spec.ts'],
      ['b.spec.ts', 'c.spec.ts', 'd.spec.ts']
    ]);
  });

  void it('weighs a spec without a recorded duration as the median one', () => {
    const durations = { 'a.spec.ts': 10, 'b.spec.ts': 30, 'c.spec.ts': 50 };

    assert.deepEqual(shards([...Object.keys(durations), 'new.spec.ts'], durations, 2), [
      ['a.spec.ts', 'c.spec.ts'],
      ['b.spec.ts', 'new.spec.ts']
    ]);
  });

  void it('starts the first and the last shard from the work only they have', () => {
    const durations = { 'a.spec.ts': 30, 'b.spec.ts': 20, 'c.spec.ts': 20, 'd.spec.ts': 10 };

    assert.deepEqual(shards(Object.keys(durations), durations, 3, { first: 10, last: 40 }), [
      ['b.spec.ts', 'c.spec.ts'],
      ['a.spec.ts', 'd.spec.ts'],
      []
    ]);
  });

  void it('weighs an i18n-layout spec as nothing', () => {
    const durations = { 'a.spec.ts': 10, 'b.spec.ts': 10 };

    assert.deepEqual(
      shards([...Object.keys(durations), 'i18nLayoutNew.spec.ts'], durations, 2, { first: 1, last: 0 }),
      [['b.spec.ts'], ['a.spec.ts', 'i18nLayoutNew.spec.ts']]
    );
  });

  for (const total of [3, 4, 5]) {
    for (const extra of [undefined, { first: 40, last: 80 }]) {
      void it(`puts every committed spec in exactly one of ${total} shards, ${extra ? 'with' : 'without'} extra work`, () => {
        const specs = listSpecs(FIXTURE_DIR);
        const all = shards(specs, readDurations(DURATIONS_FILE), total, extra).flat();

        assert.ok(specs.length > 0);
        assert.deepEqual([...all].sort(), specs);
      });
    }
  }
});

void describe('durations.json', () => {
  void it('has a duration for every spec of the blocking pass', () => {
    const durations = readDurations(DURATIONS_FILE);
    const missing = listSpecs(FIXTURE_DIR).filter(
      (spec) => !I18N_LAYOUT_SPECS.test(spec) && !(spec in durations)
    );

    assert.deepEqual(
      missing,
      [],
      'add the seconds these specs take to durations.json (README.md, "Fixture shards")'
    );
  });
});
