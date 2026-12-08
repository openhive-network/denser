import { describe, it } from 'mocha';
import { expect } from 'chai';
import { PasswordChangeRefusedError, passwordChangeRefusal, type RoleAuthorityValue } from './password-change';

const NEW_KEY = 'STM_new';

const authority = (fields: Partial<RoleAuthorityValue> = {}): RoleAuthorityValue => ({
  weight_threshold: 1,
  account_auths: {},
  key_auths: { [NEW_KEY]: 1 },
  ...fields
});

describe('passwordChangeRefusal', () => {
  it('signs a role that holds exactly the new key with weight 1 under a threshold of 1', () => {
    expect(passwordChangeRefusal(authority(), NEW_KEY)).to.equal(null);
  });

  it('refuses another threshold, below or above 1', () => {
    for (const weight_threshold of [0, 0.5, 2]) {
      expect(passwordChangeRefusal(authority({ weight_threshold }), NEW_KEY)).to.equal('threshold');
    }
  });

  it('refuses an account entry', () => {
    expect(passwordChangeRefusal(authority({ account_auths: { app: 1 } }), NEW_KEY)).to.equal('account');
  });

  it('refuses another key beside the new one, the new key with another weight, or another key alone', () => {
    expect(passwordChangeRefusal(authority({ key_auths: { [NEW_KEY]: 1, STM_other: 1 } }), NEW_KEY)).to.equal('other_key');
    expect(passwordChangeRefusal(authority({ key_auths: { [NEW_KEY]: 2 } }), NEW_KEY)).to.equal('other_key');
    expect(passwordChangeRefusal(authority({ key_auths: { STM_other: 1 } }), NEW_KEY)).to.equal('other_key');
    expect(passwordChangeRefusal(authority({ key_auths: {} }), NEW_KEY)).to.equal('other_key');
  });
});

describe('PasswordChangeRefusedError', () => {
  it('names the role and the reason', () => {
    const error = new PasswordChangeRefusedError('active', 'account');
    expect(error).to.be.instanceOf(Error);
    expect(error.name).to.equal('PasswordChangeRefusedError');
    expect([error.role, error.reason]).to.deep.equal(['active', 'account']);
  });
});
