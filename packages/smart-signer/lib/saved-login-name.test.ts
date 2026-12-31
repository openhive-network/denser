import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readLoginName, savedLoginName } from './saved-login-name.ts';

const SECRETS = ['safeStorage', 'googleDrive', 'posting', 'active', 'owner', 'memo'] as const;

describe('savedLoginName', () => {
  it('gives every secret of an account a name of its own, none of them the bare account name', () => {
    const names = SECRETS.map((secret) => savedLoginName('alice', secret));
    assert.equal(names[0], 'alice (Safe Storage)');
    assert.equal(new Set([...names, 'alice']).size, SECRETS.length + 1);
  });

  it('names nothing while no account is entered', () => {
    assert.equal(savedLoginName('', 'safeStorage'), '');
  });
});

describe('readLoginName', () => {
  it('gives the account and the secret of a saved name', () => {
    for (const secret of SECRETS) {
      assert.deepEqual(readLoginName(savedLoginName('alice', secret)), { account: 'alice', secret });
    }
  });

  it('leaves what the user types as it is', () => {
    for (const typed of ['alice', 'al ice', 'alice (work)', '', 'alice (Safe Storage) x']) {
      assert.deepEqual(readLoginName(typed), { account: typed, secret: null });
    }
  });
});
