import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { expectShownReputationToSettle, type IReputationReading } from './reputation.ts';

const MAX_RELOADS = 3;

/** A page whose n-th load shows and reads `loads[n]`; the last one repeats. */
function pageOf(...loads: IReputationReading[]) {
  let reloads = 0;
  return {
    read: async () => loads[Math.min(reloads, loads.length - 1)],
    reload: async () => {
      reloads++;
    },
    reloads: () => reloads
  };
}

void describe('expectShownReputationToSettle', () => {
  void it('accepts a matching card without a reload', async () => {
    const page = pageOf({ shownText: '(45)', apiReputation: 45.97 });
    await expectShownReputationToSettle(page.read, page.reload, MAX_RELOADS);
    assert.equal(page.reloads(), 0);
  });

  void it('accepts a reputation that changed after the render once a reload shows it', async () => {
    const settled = { shownText: '(45)', apiReputation: 45.2 };
    const page = pageOf({ shownText: '(38)', apiReputation: 45.2 }, settled);
    assert.equal(await expectShownReputationToSettle(page.read, page.reload, MAX_RELOADS), settled);
    assert.equal(page.reloads(), 1);
  });

  void it('accepts a match on the last allowed reload', async () => {
    const stale = { shownText: '(38)', apiReputation: 45.2 };
    const page = pageOf(stale, stale, stale, { shownText: '(45)', apiReputation: 45.2 });
    await expectShownReputationToSettle(page.read, page.reload, MAX_RELOADS);
    assert.equal(page.reloads(), MAX_RELOADS);
  });

  void it('rejects a card that keeps showing another reputation', async () => {
    const page = pageOf({ shownText: '(38)', apiReputation: 45.2 });
    await assert.rejects(
      expectShownReputationToSettle(page.read, page.reload, MAX_RELOADS),
      /reputation shown vs API after 3 reloads[\s\S]*\(45\)[\s\S]*\(38\)/
    );
    assert.equal(page.reloads(), MAX_RELOADS);
  });
});
