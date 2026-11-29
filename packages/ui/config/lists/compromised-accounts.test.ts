import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import compromisedAccounts, { isFromCompromisedAccount } from './compromised-accounts.ts';

describe('compromised-accounts', () => {
  it('lists one account name per entry', () => {
    assert.ok(compromisedAccounts.includes('iscrak'));
    compromisedAccounts.forEach((name) => assert.match(name, /^[a-z0-9.-]+$/));
  });

  it('recognizes notifications caused by a listed account', () => {
    assert.equal(isFromCompromisedAccount({ msg: '@iscrak mentioned you', url: '@iscrak/re-ashtv-abc' }), true);
    assert.equal(isFromCompromisedAccount({ msg: '@ISCRAK replied to your comment', url: '' }), true);
    assert.equal(isFromCompromisedAccount({ msg: 'something', url: '@iscrak/re-ashtv-abc' }), true);
  });

  it('keeps other notifications', () => {
    assert.equal(isFromCompromisedAccount({ msg: '@alice mentioned you', url: '@alice/post' }), false);
    assert.equal(isFromCompromisedAccount({ msg: '@alice replied to @iscrak', url: '@alice/re-iscrak' }), false);
    assert.equal(isFromCompromisedAccount({ msg: '@iscrakx mentioned you', url: '@iscrakx/post' }), false);
  });
});
