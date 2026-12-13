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

  test("leaves to the broadcast what it cannot follow: an unread or nested grant, a role the account's keys cannot meet", () => {
    const grantedTo = (name: string) => ({
      ...ALICE,
      posting: { weight_threshold: 1, account_auths: [[name, 1]] as [string, number][], key_auths: [[POSTING, 1]] as [string, number][] }
    });
    const nested = {
      ...ALICE,
      posting: { weight_threshold: 1, account_auths: [['deeper', 1]] as [string, number][], key_auths: [] as [string, number][] }
    };
    const unmeetable = { ...ALICE, posting: { weight_threshold: 1, account_auths: [], key_auths: [] } };
    const required = [{ account: 'alice', role: 'posting' as const }];
    assert.equal(findAuthorityShortfall(required, accounts(grantedTo('app')), [STRANGER]), null);
    assert.equal(
      findAuthorityShortfall(required, new Map([...accounts(grantedTo('app')), ['app', nested]]), [STRANGER]),
      null
    );
    assert.equal(findAuthorityShortfall(required, accounts(unmeetable), [STRANGER]), null);
  });

  test('names an account the chain does not have', () => {
    assert.deepEqual(findAuthorityShortfall([{ account: 'alice', role: 'posting' }], accounts(null), [POSTING]), {
      kind: 'unknown_account',
      account: 'alice'
    });
  });
});
