import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { appendOlderNotifications, replaceHeadNotifications } = await import('./merge-notifications.ts');

const item = (id: number | string) => ({ id, msg: `n${id}`, url: '', date: '', type: 'vote', score: 0 });
const ids = (list: { id?: number | string }[] | null | undefined) => list?.map((n) => n.id);

describe('replaceHeadNotifications', () => {
  it('shows exactly the fresh head while no older page was asked for', () => {
    // The fresh answer lacks 4 and so reaches one row further back, to 1.
    const head = [item(5), item(3), item(2), item(1)];
    assert.deepEqual(ids(replaceHeadNotifications([item(5), item(4), item(3), item(2)], head, false)), [5, 3, 2, 1]);
  });

  it('puts new rows above the loaded older pages', () => {
    const loaded = [item(10), item(9), item(8), item(2), item(1)];
    const head = [item(12), item(11), item(10)];
    assert.deepEqual(ids(replaceHeadNotifications(loaded, head, true)), [12, 11, 10, 9, 8, 2, 1]);
  });

  it('keeps the order when the fresh head differs in the middle and at its end', () => {
    const loaded = [item(9), item(8), item(7), item(5), item(4)];
    const head = [item(9), item(7), item(6)];
    assert.deepEqual(ids(replaceHeadNotifications(loaded, head, true)), [9, 7, 6, 5, 4]);
  });

  it('compares string ids past 2^53 exactly', () => {
    const loaded = [item('90979875153772548'), item('90979875153772547'), item('90979875153772546')];
    const head = [item('90979875153772549'), item('90979875153772547')];
    assert.deepEqual(ids(replaceHeadNotifications(loaded, head, true)), [
      '90979875153772549',
      '90979875153772547',
      '90979875153772546'
    ]);
  });

  it('keeps the loaded list when the head is empty', () => {
    const loaded = [item(3), item(2)];
    assert.equal(replaceHeadNotifications(loaded, [], false), loaded);
    assert.equal(replaceHeadNotifications(loaded, null, true), loaded);
  });

  it('takes the head when nothing is loaded yet', () => {
    const head = [item(1)];
    assert.equal(replaceHeadNotifications(undefined, head, true), head);
  });
});

describe('appendOlderNotifications', () => {
  it('appends the next page without the rows already loaded', () => {
    assert.deepEqual(ids(appendOlderNotifications([item(5), item(4)], [item(4), item(3)])), [5, 4, 3]);
    assert.deepEqual(ids(appendOlderNotifications(undefined, [item(3)])), [3]);
  });
});
