import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authorityConfirmation, roleChanges } from './authority-changes.ts';
import type { RoleAuthority } from './authority-checks.ts';

const role = (
  level: string,
  keys: [string, number][],
  threshold = 1,
  accounts: [string, number][] = []
): RoleAuthority => ({
  level,
  key_auths: keys.map(([keyOrAccount, thresholdWeight]) => ({ keyOrAccount, thresholdWeight })),
  account_auths: accounts.map(([keyOrAccount, thresholdWeight]) => ({ keyOrAccount, thresholdWeight })),
  weight_threshold: threshold
});

const ACCOUNT = [
  role('owner', [['STM_OWNER', 1]]),
  role('active', [['STM_ACTIVE', 1]], 1, [['friend', 1]]),
  role('posting', [['STM_POSTING', 1]])
];
const edit = (level: string, changed: RoleAuthority) => ACCOUNT.map((r) => (r.level === level ? changed : r));

describe('roleChanges', () => {
  it('lists nothing for authorities left as they were, in whatever order', () => {
    assert.deepEqual(roleChanges(ACCOUNT, ACCOUNT), []);
    const reordered = edit('active', role('active', [['STM_ACTIVE', 1]], 1, [['friend', 1]]));
    assert.deepEqual(roleChanges(ACCOUNT, reordered), []);
  });

  it('lists a changed role in full: its threshold and every key and account with its weight', () => {
    const after = edit('active', role('active', [['STM_ACTIVE', 2], ['STM_NEW', 1]], 2, [['friend', 1]]));
    assert.deepEqual(roleChanges(ACCOUNT, after), [
      {
        level: 'active',
        threshold: 2,
        keys: [
          { keyOrAccount: 'STM_ACTIVE', thresholdWeight: 2 },
          { keyOrAccount: 'STM_NEW', thresholdWeight: 1 }
        ],
        accounts: [{ keyOrAccount: 'friend', thresholdWeight: 1 }],
        grantedAccounts: []
      }
    ]);
  });

  it('names an account added to the owner or active role, not one it already held or one added to posting', () => {
    const after = ACCOUNT.map((r) => ({
      ...r,
      account_auths: [...r.account_auths, { keyOrAccount: 'stranger', thresholdWeight: 1 }]
    }));
    assert.deepEqual(
      roleChanges(ACCOUNT, after).map(({ level, grantedAccounts }) => [level, grantedAccounts]),
      [
        ['owner', ['stranger']],
        ['active', ['stranger']],
        ['posting', []]
      ]
    );
  });
});

describe('authorityConfirmation', () => {
  it('takes an acknowledgement for an account added to owner or active, or a raised owner threshold', () => {
    const granted = edit('owner', role('owner', [['STM_OWNER', 1]], 1, [['stranger', 1]]));
    assert.equal(authorityConfirmation({ before: ACCOUNT, after: granted, risks: [] }).needsAcknowledgement, true);
    const raised = edit('owner', role('owner', [['STM_OWNER', 1], ['STM_SECOND', 1]], 2));
    assert.equal(
      authorityConfirmation({ before: ACCOUNT, after: raised, risks: ['owner_threshold'] }).needsAcknowledgement,
      true
    );
  });

  it('takes none for lowering a threshold or adding an account to posting', () => {
    const before = edit('active', role('active', [['STM_ACTIVE', 1], ['STM_B', 1]], 2));
    const lowered = edit('active', role('active', [['STM_ACTIVE', 1], ['STM_B', 1]], 1));
    const confirmation = authorityConfirmation({ before, after: lowered, risks: [] });
    assert.equal(confirmation.needsAcknowledgement, false);
    assert.deepEqual(confirmation.roles.map(({ level, threshold }) => [level, threshold]), [['active', 1]]);
    const posting = edit('posting', role('posting', [['STM_POSTING', 1]], 1, [['app', 1]]));
    assert.equal(authorityConfirmation({ before: ACCOUNT, after: posting, risks: [] }).needsAcknowledgement, false);
  });

  it('names the new memo key only when it changes', () => {
    assert.equal(
      authorityConfirmation({ before: ACCOUNT, after: ACCOUNT, memoBefore: 'STM_M', memoAfter: 'STM_M', risks: [] }).memoKey,
      undefined
    );
    assert.equal(
      authorityConfirmation({ before: ACCOUNT, after: ACCOUNT, memoBefore: 'STM_M', memoAfter: 'STM_N', risks: [] }).memoKey,
      'STM_N'
    );
  });
});
