import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { numberInputText, parseNumberInput } from './number-input.ts';

describe('parseNumberInput', () => {
  it('reads a plain decimal number as typed, fractions and signs included', () => {
    assert.equal(parseNumberInput('1'), 1);
    assert.equal(parseNumberInput(' 42 '), 42);
    assert.equal(parseNumberInput('0'), 0);
    assert.equal(parseNumberInput('0.5'), 0.5);
    assert.equal(parseNumberInput('-1'), -1);
    assert.equal(parseNumberInput('2.'), 2);
  });

  it('reads an empty field and text that is not a plain number as NaN, never as 0', () => {
    for (const text of ['', '   ', 'abc', '1e3', '0x10', '1,5', '-', '.']) {
      assert.ok(Number.isNaN(parseNumberInput(text)), JSON.stringify(text));
    }
  });
});

describe('numberInputText', () => {
  it('shows a number as is and NaN as an empty field', () => {
    assert.equal(numberInputText(3), '3');
    assert.equal(numberInputText(0.5), '0.5');
    assert.equal(numberInputText(NaN), '');
  });
});
