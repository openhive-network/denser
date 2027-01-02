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
  type IExtraWork,
  type SpecDurations
} from './shard-specs.ts';

const FIXTURE_DIR = path.join(import.meta.dirname, '..', '..', 'fixture');
const DURATIONS_FILE = path.join(import.meta.dirname, 'durations.json');
const MAX_SPECS_WITHOUT_DURATION = 5;

/**
 * Notes the specs of the blocking pass that have no recorded duration. They only count as the median
 * one, so a few are fine; throws above MAX_SPECS_WITHOUT_DURATION, where the shards could drift apart.
 */
function checkDurations(specs: string[], durations: SpecDurations, note: (message: string) => void): void {
  const missing = specs.filter((spec) => !I18N_LAYOUT_SPECS.test(spec) && !(spec in durations));
  if (missing.length === 0) return;
  const message =
    `${missing.length} without a duration (at most ${MAX_SPECS_WITHOUT_DURATION} specs may lack one): ` +
    `${missing.join(', ')}. Add the seconds they take to durations.json (README.md, "Fixture shards")`;
  assert.ok(missing.length <= MAX_SPECS_WITHOUT_DURATION, message);
  note(message);
}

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

void describe('checkDurations', () => {
  const durations = { 'a.spec.ts': 10 };
  const newSpecs = (count: number) => Array.from({ length: count }, (_, i) => `new${i + 1}.spec.ts`);
  const notesFor = (specs: string[], recorded: SpecDurations = durations) => {
    const notes: string[] = [];
    checkDurations(specs, recorded, (message) => notes.push(message));
    return notes;
  };

  void it('notes nothing when every spec has a duration, also one for a spec that is not there', () => {
    assert.deepEqual(notesFor(['a.spec.ts'], { ...durations, 'elsewhere.spec.ts': 5 }), []);
  });

  void it('passes with 5 specs missing and names them', () => {
    const notes = notesFor(['a.spec.ts', ...newSpecs(5)]);

    assert.equal(notes.length, 1);
    assert.ok(notes[0].includes(`: ${newSpecs(5).join(', ')}.`));
  });

  void it('fails with 6 specs missing and names them', () => {
    assert.throws(
      () => notesFor(['a.spec.ts', ...newSpecs(6)]),
      (error: Error) => error.message.includes(`: ${newSpecs(6).join(', ')}.`)
    );
  });

  void it('never counts i18n-layout specs', () => {
    const i18nSpecs = Array.from({ length: 6 }, (_, i) => `i18nLayoutNew${i + 1}.spec.ts`);

    assert.deepEqual(notesFor(['a.spec.ts', ...i18nSpecs]), []);
  });
});

void describe('durations.json', () => {
  void it('has a duration for all but a few specs of the blocking pass', (t) => {
    checkDurations(listSpecs(FIXTURE_DIR), readDurations(DURATIONS_FILE), (message) => t.diagnostic(message));
  });
});
