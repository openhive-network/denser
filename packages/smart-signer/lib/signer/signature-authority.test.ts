import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { findAuthorityShortfall, grantedAccountsOf } from './signature-authority.ts';

const OWNER = 'STM-owner';
const ACTIVE = 'STM-active';
const POSTING = 'STM-posting';
const STRANGER = 'STM-stranger';

const single = (key: string) => ({ weight_threshold: 1, account_auths: [], key_auths: [[key, 1]] as [string, number][] });

const ALICE = { owner: single(OWNER), active: single(ACTIVE), posting: single(POSTING) };
const accounts = (alice: typeof ALICE | null) => new Map(alice ? [['alice', alice]] : []);

describe('findAuthorityShortfall', () => {
  test("takes the role's own key, and the owner key for the active role", () => {
    assert.equal(findAuthorityShortfall([{ account: 'alice', role: 'posting' }], accounts(ALICE), [POSTING]), null);
    assert.equal(findAuthorityShortfall([{ account: 'alice', role: 'active' }], accounts(ALICE), [ACTIVE]), null);
    assert.equal(findAuthorityShortfall([{ account: 'alice', role: 'active' }], accounts(ALICE), [OWNER]), null);
  });

  test('refuses a key the account does not accept for the role', () => {
    const cases: [string, 'posting' | 'active' | 'owner'][] = [
      [STRANGER, 'posting'],
      [POSTING, 'active'],
      [ACTIVE, 'posting'],
      [ACTIVE, 'owner']
    ];
    for (const [key, role] of cases) {
      assert.deepEqual(
        findAuthorityShortfall([{ account: 'alice', role }], accounts(ALICE), [key]),
        { kind: 'missing_authority', account: 'alice', role },
        `${key} as ${role}`
      );
    }
  });

  test('adds the weights of several signing keys against the threshold', () => {
    const multisig = {
      ...ALICE,
      active: { weight_threshold: 2, account_auths: [], key_auths: [[ACTIVE, 1], [OWNER, 1]] as [string, number][] }
    };
    const required = [{ account: 'alice', role: 'active' as const }];
    assert.deepEqual(findAuthorityShortfall(required, accounts(multisig), [ACTIVE]), {
      kind: 'missing_authority',
      account: 'alice',
      role: 'active'
    });
    assert.equal(findAuthorityShortfall(required, accounts(multisig), [ACTIVE, OWNER]), null);
  });

  test('takes the key of an account the role is granted to, read with the account, and refuses others', () => {
    const APP_POSTING = 'STM-app-posting';
    const granted = {
      ...ALICE,
      posting: { weight_threshold: 1, account_auths: [['app', 1]] as [string, number][], key_auths: [[POSTING, 1]] as [string, number][] }
    };
    const app = { owner: single('STM-app-owner'), active: single('STM-app-active'), posting: single(APP_POSTING) };
    const required = [{ account: 'alice', role: 'posting' as const }];
    assert.deepEqual(grantedAccountsOf(required, accounts(granted)), ['app']);
    const read = new Map([...accounts(granted), ['app', app]]);
    assert.deepEqual(grantedAccountsOf(required, read), []);
    assert.equal(findAuthorityShortfall(required, read, [APP_POSTING]), null);
    assert.deepEqual(findAuthorityShortfall(required, read, ['STM-app-active']), {
      kind: 'missing_authority',
      account: 'alice',
      role: 'posting'
    });
    assert.deepEqual(findAuthorityShortfall(required, read, [STRANGER]), {
      kind: 'missing_authority',
      account: 'alice',
      role: 'posting'
    });
  });

  test("refuses a stranger's key when the account's own keys can meet the role, whatever accounts it grants to", () => {
    const grantedTo = (name: string) => ({
      ...ALICE,
      posting: { weight_threshold: 1, account_auths: [[name, 1]] as [string, number][], key_auths: [[POSTING, 1]] as [string, number][] }
    });
    const app = { ...ALICE, posting: grantedTo('deeper').posting };
    const required = [{ account: 'alice', role: 'posting' as const }];
    const refused = { kind: 'missing_authority', account: 'alice', role: 'posting' };
    const withApp = new Map([...accounts(grantedTo('app')), ['app', app]]);
    assert.deepEqual(findAuthorityShortfall(required, withApp, [STRANGER]), refused);
    assert.equal(findAuthorityShortfall(required, withApp, [POSTING]), null);
    assert.deepEqual(findAuthorityShortfall(required, accounts(grantedTo('app')), [STRANGER]), refused);
  });

  test('follows grants two accounts deep, as hived does, and no further', () => {
    const grantedTo = (name: string, key: string) => ({
      owner: single(`${key}-owner`),
      active: single(`${key}-active`),
      posting: { weight_threshold: 1, account_auths: [[name, 1]] as [string, number][], key_auths: [[key, 1]] as [string, number][] }
    });
    const required = [{ account: 'alice', role: 'posting' as const }];
    const alice = grantedTo('app', POSTING);
    const app = grantedTo('deeper', 'STM-app');
    const chain = new Map([
      ['alice', alice],
      ['app', app],
      ['deeper', grantedTo('deepest', 'STM-deeper')],
      ['deepest', grantedTo('alice', 'STM-deepest')]
    ]);
    assert.deepEqual(grantedAccountsOf(required, new Map([['alice', alice]])), ['app']);
    assert.deepEqual(grantedAccountsOf(required, new Map([['alice', alice], ['app', app]])), ['deeper']);
    assert.deepEqual(grantedAccountsOf(required, chain), []);
    assert.equal(findAuthorityShortfall(required, chain, ['STM-app']), null);
    assert.equal(findAuthorityShortfall(required, chain, ['STM-deeper']), null);
    assert.deepEqual(findAuthorityShortfall(required, chain, ['STM-deepest']), {
      kind: 'missing_authority',
      account: 'alice',
      role: 'posting'
    });
  });

  test("leaves to the broadcast a role the account's own keys cannot meet alone", () => {
    const delegated = {
      ...ALICE,
      posting: { weight_threshold: 1, account_auths: [['app', 1]] as [string, number][], key_auths: [] as [string, number][] }
    };
    const unmeetable = { ...ALICE, posting: { weight_threshold: 1, account_auths: [], key_auths: [] } };
    const required = [{ account: 'alice', role: 'posting' as const }];
    assert.equal(findAuthorityShortfall(required, accounts(delegated), [STRANGER]), null);
    assert.equal(findAuthorityShortfall(required, accounts(unmeetable), [STRANGER]), null);
  });

  test('names an account the chain does not have', () => {
    assert.deepEqual(findAuthorityShortfall([{ account: 'alice', role: 'posting' }], accounts(null), [POSTING]), {
      kind: 'unknown_account',
      account: 'alice'
    });
  });
});
