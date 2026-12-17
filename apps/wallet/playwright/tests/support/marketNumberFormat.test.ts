import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MARKET_AMOUNT_FORMAT, MARKET_PRICE_FORMAT } from './marketNumberFormat.ts';

void describe('MARKET_AMOUNT_FORMAT', () => {
  void it('accepts amounts with and without thousands separators', () => {
    for (const amount of ['0.001', '999.999', '5,902.531', '1,000.000', '12,345,678.900']) {
      assert.match(amount, MARKET_AMOUNT_FORMAT);
    }
  });

  void it('rejects malformed amounts', () => {
    for (const amount of [
      '',
      '5902',
      '5,902.53',
      '5,902.5310',
      '59,02.531',
      '5,9022.531',
      ',902.531',
      '5,902,.531',
      '0001,000.000',
      '5 902.531',
      '5.902,531',
      '-5.000',
      'NaN',
      '5,902.531 HIVE'
    ]) {
      assert.doesNotMatch(amount, MARKET_AMOUNT_FORMAT, amount);
    }
  });
});

void describe('MARKET_PRICE_FORMAT', () => {
  void it('takes six decimals, grouped like the amounts', () => {
    assert.match('0.245000', MARKET_PRICE_FORMAT);
    assert.match('1,234.567890', MARKET_PRICE_FORMAT);
    assert.doesNotMatch('0.245', MARKET_PRICE_FORMAT);
    assert.doesNotMatch('1234,567890', MARKET_PRICE_FORMAT);
  });
});
