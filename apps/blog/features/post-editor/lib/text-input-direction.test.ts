import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { textInputDir } = await import('./text-input-direction.ts');

describe('textInputDir', () => {
  it('gives a field with letters dir="auto", whatever their script', () => {
    assert.equal(textInputDir('Is it ok?'), 'auto');
    assert.equal(textInputDir('هل هذا جيد؟'), 'auto');
    assert.equal(textInputDir('#hive photo'), 'auto');
  });

  it('leaves an empty or letterless field to the UI direction', () => {
    assert.equal(textInputDir(''), undefined);
    assert.equal(textInputDir(undefined), undefined);
    assert.equal(textInputDir('?! 123'), undefined);
  });
});
