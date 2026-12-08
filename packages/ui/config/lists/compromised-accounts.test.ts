import { describe, it } from 'mocha';
import { expect } from 'chai';
import compromisedAccounts, {
  isCompromisedAccount,
  isFromCompromisedAccount,
  setOnChainCompromisedAccounts
} from './compromised-accounts';

describe('compromised-accounts', () => {
  it('lists one account name per entry', () => {
    expect(compromisedAccounts).to.include('iscrak');
    compromisedAccounts.forEach((name) => expect(name).to.match(/^[a-z0-9.-]+$/));
  });

  it('recognizes notifications caused by a listed account', () => {
    expect(isFromCompromisedAccount({ msg: '@iscrak mentioned you', url: '@iscrak/re-ashtv-abc' })).to.equal(true);
    expect(isFromCompromisedAccount({ msg: '@ISCRAK replied to your comment', url: '' })).to.equal(true);
    expect(isFromCompromisedAccount({ msg: 'something', url: '@iscrak/re-ashtv-abc' })).to.equal(true);
  });

  it('keeps other notifications', () => {
    expect(isFromCompromisedAccount({ msg: '@alice mentioned you', url: '@alice/post' })).to.equal(false);
    expect(isFromCompromisedAccount({ msg: '@alice replied to @iscrak', url: '@alice/re-iscrak' })).to.equal(false);
    expect(isFromCompromisedAccount({ msg: '@iscrakx mentioned you', url: '@iscrakx/post' })).to.equal(false);
  });

  it('also checks the names of the on-chain list', () => {
    setOnChainCompromisedAccounts(['onchain-only']);
    expect(isCompromisedAccount('onchain-only')).to.equal(true);
    expect(isCompromisedAccount('iscrak')).to.equal(true);
    expect(isFromCompromisedAccount({ msg: '@onchain-only mentioned you', url: '' })).to.equal(true);
    setOnChainCompromisedAccounts([]);
    expect(isCompromisedAccount('onchain-only')).to.equal(false);
    expect(isCompromisedAccount(undefined)).to.equal(false);
  });
});
