import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { accountRecoveryUrl } from './account-recovery-url.ts';

describe('accountRecoveryUrl', () => {
  it('accepts an absolute https URL', () => {
    assert.equal(accountRecoveryUrl('https://recovery.example/start/'), 'https://recovery.example/start/');
  });

  it('normalises the address it accepts', () => {
    assert.equal(accountRecoveryUrl('HTTPS://Recovery.Example'), 'https://recovery.example/');
  });

  for (const value of [undefined, '', 'http://recovery.example/', '/recovery', 'recovery.example', 'javascript:alert(1)', 'ftp://recovery.example/']) {
    it(`means no tool for ${JSON.stringify(value)}`, () => {
      assert.equal(accountRecoveryUrl(value), null);
    });
  }
});
