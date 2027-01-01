import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { RoleAuthority } from './authority-checks.ts';
import {
  CredentialError,
  credentialKind,
  currentPublicKeys,
  ownerKeyOf,
  passwordChange,
  postingAccountsOf,
  roleAuthoritiesOf,
  type ChangedRole,
  type KeyDerivation
} from './change-password-keys.ts';

// Stands in for wax: a private key is `WIF:<public key>`, a password derives `WIF:PUB_<role>_<password>`
const derivation: KeyDerivation = {
  publicKeyOf: (wif) => {
    // As wax, reads over white space around a private key
    const key = wif.trim();
    if (!key.startsWith('WIF:')) throw new Error('not a private key');
    return key.slice('WIF:'.length);
  },
  keyFromPassword: (_username, role, password) => ({
    wifPrivateKey: `WIF:PUB_${role}_${password}`,
    associatedPublicKey: `PUB_${role}_${password}`
  })
};

const role = (level: ChangedRole, keys: string[]): RoleAuthority => ({
  level,
  key_auths: keys.map((keyOrAccount) => ({ keyOrAccount, thresholdWeight: 1 })),
  account_auths: [],
  weight_threshold: 1
});

const MASTER_ACCOUNT = [
  role('owner', ['PUB_owner_old']),
  role('active', ['PUB_active_old']),
  role('posting', ['PUB_posting_old'])
];

const refusal = (code: string, role: string) => (error: unknown) =>
  error instanceof CredentialError && error.code === code && error.role === role;

describe('credentialKind', () => {
  it('reads a private key as the owner key and anything else as the master password', () => {
    assert.equal(credentialKind('WIF:PUB_owner_old', derivation), 'owner_key');
    assert.equal(credentialKind('P5old', derivation), 'master_password');
  });
});

describe('ownerKeyOf', () => {
  it('is the owner key typed, or the one the master password typed derives', () => {
    assert.equal(ownerKeyOf('alice', 'WIF:PUB_owner_old', derivation), 'WIF:PUB_owner_old');
    assert.equal(ownerKeyOf('alice', 'old', derivation), 'WIF:PUB_owner_old');
  });

  it('is the owner key alone when it was pasted with white space around it', () => {
    assert.equal(ownerKeyOf('alice', ' WIF:PUB_owner_old\n', derivation), 'WIF:PUB_owner_old');
  });
});

describe('currentPublicKeys', () => {
  it('derives every role key from the master password', () => {
    assert.deepEqual(currentPublicKeys('alice', 'old', MASTER_ACCOUNT, derivation), {
      owner: 'PUB_owner_old',
      active: 'PUB_active_old',
      posting: 'PUB_posting_old'
    });
  });

  it('refuses a master password that derives another owner key', () => {
    assert.throws(() => currentPublicKeys('alice', 'wrong', MASTER_ACCOUNT, derivation), refusal('wrong_password', 'owner'));
  });

  it('replaces the only active and posting key when the master password derives another one', () => {
    const replaced = [MASTER_ACCOUNT[0], role('active', ['PUB_active_other']), role('posting', ['PUB_posting_other'])];
    const expected = { owner: 'PUB_owner_old', active: 'PUB_active_other', posting: 'PUB_posting_other' };
    assert.deepEqual(currentPublicKeys('alice', 'old', replaced, derivation), expected);
  });

  it('takes the key the master password derives among several, and refuses several without it', () => {
    const withActive = (keys: string[]) => [MASTER_ACCOUNT[0], role('active', keys), MASTER_ACCOUNT[2]];
    const among = currentPublicKeys('alice', 'old', withActive(['PUB_other', 'PUB_active_old']), derivation);
    assert.equal(among.active, 'PUB_active_old');
    assert.throws(
      () => currentPublicKeys('alice', 'old', withActive(['PUB_other', 'PUB_another']), derivation),
      refusal('wrong_password', 'active')
    );
  });

  it('builds the same replacements from the owner private key as from the master password', () => {
    const fromOwnerKey = currentPublicKeys('alice', 'WIF:PUB_owner_old', MASTER_ACCOUNT, derivation);
    assert.deepEqual(fromOwnerKey, currentPublicKeys('alice', 'old', MASTER_ACCOUNT, derivation));
    assert.deepEqual(
      passwordChange('alice', fromOwnerKey, 'new', derivation, false),
      passwordChange('alice', currentPublicKeys('alice', 'old', MASTER_ACCOUNT, derivation), 'new', derivation, false)
    );
  });

  it('refuses a private key that is not the owner key', () => {
    assert.throws(
      () => currentPublicKeys('alice', 'WIF:PUB_active_old', MASTER_ACCOUNT, derivation),
      refusal('not_owner_key', 'owner')
    );
  });

  it('refuses the owner key when a role holds several keys, as which to replace is unknown', () => {
    const twoPostingKeys = [MASTER_ACCOUNT[0], MASTER_ACCOUNT[1], role('posting', ['PUB_posting_old', 'PUB_app'])];
    assert.throws(
      () => currentPublicKeys('alice', 'WIF:PUB_owner_old', twoPostingKeys, derivation),
      refusal('role_not_single_key', 'posting')
    );
  });
});

describe('passwordChange', () => {
  const current = { owner: 'PUB_owner_old', active: 'PUB_active_old', posting: 'PUB_posting_old' };

  it('replaces every role key with the one the new password derives', () => {
    assert.deepEqual(passwordChange('alice', current, 'new', derivation, false), {
      account: 'alice',
      keys: {
        owner: { old: 'PUB_owner_old', new: 'PUB_owner_new' },
        active: { old: 'PUB_active_old', new: 'PUB_active_new' },
        posting: { old: 'PUB_posting_old', new: 'PUB_posting_new' }
      },
      wifs: { owner: 'WIF:PUB_owner_new', active: 'WIF:PUB_active_new', posting: 'WIF:PUB_posting_new' },
      memoKey: 'PUB_memo_new'
    });
  });

  it('keeps the posting key when asked to, and still sets the new memo key', () => {
    const change = passwordChange('alice', current, 'new', derivation, true);
    assert.deepEqual(Object.keys(change.keys), ['owner', 'active']);
    assert.deepEqual(Object.keys(change.wifs), ['owner', 'active']);
    assert.equal(change.memoKey, 'PUB_memo_new');
  });
});

describe('postingAccountsOf', () => {
  it('names the accounts allowed to post for a chain account, and none when there are none', () => {
    const posting = (accounts: string[]) => ({
      posting: {
        weight_threshold: 1,
        account_auths: accounts.map((name): [string, number] => [name, 1]),
        key_auths: [['PUB_p', 1]] as [string, number][]
      }
    });
    assert.deepEqual(postingAccountsOf(posting(['ecency.app', 'peakd.app'])), ['ecency.app', 'peakd.app']);
    assert.deepEqual(postingAccountsOf(posting([])), []);
  });
});

describe('roleAuthoritiesOf', () => {
  it("reads a chain account's owner, active and posting authorities", () => {
    const authority = (key: string) => ({ weight_threshold: 1, account_auths: [['friend', 1]] as [string, number][], key_auths: [[key, 1]] as [string, number][] });
    assert.deepEqual(
      roleAuthoritiesOf({ owner: authority('PUB_o'), active: authority('PUB_a'), posting: authority('PUB_p') }).map(
        ({ level, key_auths, account_auths }) => [level, key_auths[0].keyOrAccount, account_auths[0].keyOrAccount]
      ),
      [
        ['owner', 'PUB_o', 'friend'],
        ['active', 'PUB_a', 'friend'],
        ['posting', 'PUB_p', 'friend']
      ]
    );
  });
});
