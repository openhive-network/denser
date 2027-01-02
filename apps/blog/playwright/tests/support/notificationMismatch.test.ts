import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeNotificationMismatch, findRenderedAnswer } from './notificationMismatch.ts';

const row = (id: string) => ({
  id,
  type: 'vote',
  date: '2026-12-20T10:10:15',
  score: 50,
  msg: `@voter${id} voted on your post`,
  url: ''
});
const shown = (id: string) => ({ id, date: '2026-12-20T10:10:15.000Z', text: `@voter${id}` });
const answer = (source: string, ...ids: string[]) => ({ source, rows: ids.map(row) });

void describe('findRenderedAnswer', () => {
  const answers = [answer('first', '3', '2'), answer('second', '3', '1')];

  void it('finds the answer with the same rows in the same order', () => {
    assert.equal(findRenderedAnswer([shown('3'), shown('1')], answers), answers[1]);
  });

  void it('rejects a reordered list, an extra row and a failed answer', () => {
    assert.equal(findRenderedAnswer([shown('1'), shown('3')], answers), undefined);
    assert.equal(findRenderedAnswer([shown('3'), shown('2'), shown('1')], answers), undefined);
    assert.equal(findRenderedAnswer([], [{ source: 'failed', rows: [], failure: '503' }]), undefined);
  });
});

void describe('describeNotificationMismatch', () => {
  void it('names the differing rows of both sides, repeated rows and the source of each answer', () => {
    const report = describeNotificationMismatch(
      [shown('1'), shown('3'), shown('3')],
      [answer('lite.account_notifications from https://node.example', '3', '2'), { source: 'bridge', rows: [], failure: '503' }]
    );
    assert.equal(
      report,
      [
        'The page shows 3 notifications, which are not the rows of any of the 2 answers it received.',
        '  Shown more than once:',
        '    shown at 2: id 3, 2026-12-20T10:10:15.000Z, "@voter3"',
        '  lite.account_notifications from https://node.example answered 2 rows; rows in only one of the two:',
        '    shown at 0: id 1, 2026-12-20T10:10:15.000Z, "@voter1"',
        '    answered at 1: id 2, vote, 2026-12-20T10:10:15, score 50, "@voter2 voted on your post"',
        '  bridge failed: 503'
      ].join('\n')
    );
  });
});
