import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { expectShownPayoutToMatch, parseShownPayout } from './payout.ts';

void describe('expectShownPayoutToMatch', () => {
  const matching: [string, number][] = [
    ['$44.57', 44.565],
    ['$44.56', 44.565],
    ['$44.56', 44.56],
    ['$44.57', 44.56],
    ['$44.55', 44.56],
    ['$1,234.56', 1234.555],
    ['$0.00', 0]
  ];
  for (const [shown, api] of matching) {
    void it(`accepts ${shown} for ${api}`, () => {
      expectShownPayoutToMatch(shown, api);
    });
  }

  const mismatching: [string, number][] = [
    ['$44.59', 44.56],
    ['$44.58', 44.56],
    ['$44.54', 44.56],
    ['$1.23', 1234.56]
  ];
  for (const [shown, api] of mismatching) {
    void it(`rejects ${shown} for ${api}`, () => {
      assert.throws(() => expectShownPayoutToMatch(shown, api), /payout \$.* vs API/);
    });
  }
});

void describe('parseShownPayout', () => {
  void it('reads past the thousands separators', () => {
    assert.equal(parseShownPayout('$1,234,567.89'), 1234567.89);
  });

  for (const text of ['', '44.56', '$44.5', '$NaN', '44,56 $']) {
    void it(`rejects "${text}"`, () => {
      assert.throws(() => parseShownPayout(text), /toMatch/);
    });
  }
});
