import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor an extensionless import: point `@ui/…` at the
// package's TypeScript source.
const UI_ALIAS = '@ui/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith(UI_ALIAS)) return nextResolve(specifier, context);
    const source = new URL(`../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
    return nextResolve(source.href, context);
  }
});

const { createListWithSuggestions } = await import('./transfer-suggestions.ts');

const ACCOUNT = 'guest4test1';
/** On packages/ui/config/lists/bad-actor-list.ts */
const BAD_ACTOR = 'aalpha';
const hive = (amount: string) => ({ amount, precision: 3, nai: '@@000000021' });

// Rows as hivemind-api `accountsOperations` answers them: op types carry the `_operation` suffix.
const historyRow = (type: string, value: object) => ({
  op: { type, value },
  block: 104486998,
  trx_id: 'e05ba9964b0b8e1cec17ef6adf9d306979d3380b',
  op_pos: 0,
  op_type_id: 2,
  timestamp: '2026-03-09T19:06:18',
  virtual_op: false,
  operation_id: '448768239267217400',
  trx_in_block: 0
});
const transfer = (from: string, to: string) =>
  historyRow('transfer_operation', { from, to, amount: hive('1000'), memo: '' });

// The rows are the API's JSON, which HiveOperation types more strictly (dates, required asset fields).
type Translate = (key: string, options?: { count?: number }) => string;
type Suggest = (username: string, t: Translate, history?: object[], following?: object[]) =>
  { username: string; about: string }[];
const suggest = createListWithSuggestions as unknown as Suggest;
const t: Translate = (key, options) => (options?.count === undefined ? key : `${options.count} ${key}`);

describe('createListWithSuggestions', () => {
  it('suggests the accounts the user sent funds to, most transfers first, then followed accounts', () => {
    const history = [
      transfer(ACCOUNT, 'guest4test2'),
      transfer(ACCOUNT, 'guest4test4'),
      transfer(ACCOUNT, 'guest4test4'),
      historyRow('transfer_to_savings_operation', { from: ACCOUNT, to: 'guest4test8', amount: hive('1') }),
      historyRow('author_reward_operation', { author: ACCOUNT, permlink: 'a-post' })
    ];
    const following = [{ follower: ACCOUNT, following: 'alice', what: ['blog'] }];

    assert.deepEqual(suggest(ACCOUNT, t, history, following), [
      { username: 'guest4test4', about: '2 profile.previous_transfers' },
      { username: 'guest4test2', about: '1 profile.previous_transfers' },
      { username: 'guest4test8', about: '1 profile.previous_transfers' },
      { username: 'alice', about: 'profile.following' }
    ]);
  });

  it('counts only outgoing transfers: many incoming ones from a sender suggest nobody', () => {
    const history = [
      ...Array.from({ length: 20 }, () => transfer('guest4test9', ACCOUNT)),
      ...Array.from({ length: 3 }, () => transfer(ACCOUNT, 'guest4test2'))
    ];

    assert.deepEqual(suggest(ACCOUNT, t, history), [
      { username: 'guest4test2', about: '3 profile.previous_transfers' }
    ]);
  });

  it('labels an incoming sender the user follows as followed, not with a transfer count', () => {
    const history = [transfer('guest4test9', ACCOUNT), transfer('guest4test9', ACCOUNT)];
    const following = [{ follower: ACCOUNT, following: 'guest4test9', what: ['blog'] }];

    assert.deepEqual(suggest(ACCOUNT, t, history, following), [
      { username: 'guest4test9', about: 'profile.following' }
    ]);
  });

  it('counts a power up and a recurrent transfer to another account, not one made to the user', () => {
    const history = [
      historyRow('transfer_to_vesting_operation', { from: ACCOUNT, to: 'guest4test5', amount: hive('1') }),
      historyRow('transfer_to_vesting_operation', { from: 'guest4test6', to: ACCOUNT, amount: hive('1') }),
      historyRow('recurrent_transfer_operation', {
        from: ACCOUNT,
        to: 'guest4test7',
        amount: hive('1'),
        memo: '',
        recurrence: 24,
        executions: 2
      }),
      historyRow('recurrent_transfer_operation', {
        from: 'guest4test6',
        to: ACCOUNT,
        amount: hive('1'),
        memo: '',
        recurrence: 24,
        executions: 2
      })
    ];

    assert.deepEqual(suggest(ACCOUNT, t, history), [
      { username: 'guest4test5', about: '1 profile.previous_transfers' },
      { username: 'guest4test7', about: '1 profile.previous_transfers' }
    ]);
  });

  it('suggests nobody for market fills, interest, reward claims and savings withdrawals', () => {
    const history = [
      historyRow('fill_order_operation', {
        current_owner: 'guest4test3',
        current_orderid: 1,
        current_pays: hive('1'),
        open_owner: ACCOUNT,
        open_orderid: 2,
        open_pays: hive('1')
      }),
      historyRow('interest_operation', { owner: ACCOUNT, interest: hive('1'), is_saved_into_hbd_balance: true }),
      historyRow('claim_reward_balance_operation', { account: ACCOUNT, reward_hive: hive('1') }),
      historyRow('transfer_from_savings_operation', { from: ACCOUNT, to: 'guest4test5', amount: hive('1') }),
      historyRow('cancel_transfer_from_savings_operation', { from: ACCOUNT, request_id: 1 })
    ];

    assert.deepEqual(suggest(ACCOUNT, t, history), []);
  });

  it('lists an account that is both a recipient and followed once, with its transfer count', () => {
    const history = [transfer(ACCOUNT, 'guest4test1x'), transfer('guest4test1x', ACCOUNT)];
    const following = [
      { follower: ACCOUNT, following: 'guest4test1x', what: ['blog'] },
      { follower: ACCOUNT, following: 'alice', what: ['blog'] },
      { follower: ACCOUNT, following: 'alice', what: ['blog'] }
    ];

    assert.deepEqual(suggest(ACCOUNT, t, history, following), [
      { username: 'guest4test1x', about: '1 profile.previous_transfers' },
      { username: 'alice', about: 'profile.following' }
    ]);
  });

  it('never suggests a bad actor, sent to or followed', () => {
    const following = [{ follower: ACCOUNT, following: BAD_ACTOR, what: ['blog'] }];

    assert.deepEqual(suggest(ACCOUNT, t, [transfer(ACCOUNT, BAD_ACTOR)], following), []);
  });

  it('skips transfers the account made to itself', () => {
    assert.deepEqual(suggest(ACCOUNT, t, [transfer(ACCOUNT, ACCOUNT)]), []);
  });
});
