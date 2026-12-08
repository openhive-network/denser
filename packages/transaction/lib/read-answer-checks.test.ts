import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it } from 'mocha';
import { expect } from 'chai';
import { READ_ANSWER_CHECKS } from './read-answer-checks';
import { createReadClient, InvalidAnswerError, type IReadTransport } from './read-client';

const asset = (amount: string, nai = '@@000000021') => ({ amount, precision: 3, nai });

const ENTRY = {
  author: 'alice',
  permlink: 'a-post',
  category: 'hive',
  title: 'A post',
  body: 'Hello',
  created: '2026-01-01T00:00:00',
  children: 0,
  json_metadata: { tags: ['hive'] },
  active_votes: [],
  replies: [],
  stats: { hide: false }
};

const DYNAMIC_GLOBAL_PROPERTIES = {
  head_block_number: 1,
  time: '2026-01-01T00:00:00',
  current_supply: asset('1000'),
  current_hbd_supply: asset('1000', '@@000000013'),
  virtual_supply: asset('1000'),
  total_vesting_fund_hive: asset('1000'),
  total_vesting_shares: { amount: '2000000', precision: 6, nai: '@@000000037' },
  hbd_interest_rate: 1500
};

const ACCOUNT = {
  name: 'alice',
  json_metadata: '',
  posting_json_metadata: '{}',
  ...Object.fromEntries(
    [
      'balance',
      'savings_balance',
      'hbd_balance',
      'savings_hbd_balance',
      'vesting_shares',
      'delegated_vesting_shares',
      'received_vesting_shares',
      'vesting_withdraw_rate',
      'reward_hive_balance',
      'reward_hbd_balance',
      'reward_vesting_balance',
      'reward_vesting_hive'
    ].map((field) => [field, asset('0')])
  )
};

const WITHDRAWAL = {
  from: 'alice',
  to: 'bob',
  amount: asset('1000'),
  request_id: 1,
  complete: '2026-01-04T00:00:00',
  memo: ''
};

const check = (method: string, answer: unknown) => READ_ANSWER_CHECKS[method](answer);

/**
 * Real mainnet answers (api.hive.blog), trimmed: json_metadata as a string, `false` and `[]`, and
 * a post whose body grew by edits to `bodyLength` UTF-16 units, its body cut short here.
 */
const REAL_ANSWERS: { method: string; bodyLength?: number; answer: unknown }[] = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__/read-answers.json'), 'utf8')
);

const REST_METHODS: Record<string, string> = {
  'bridge.get_post': 'hivemind-api.post',
  'bridge.get_discussion': 'hivemind-api.postDiscussion',
  'bridge.get_account_posts': 'hivemind-api.accountPosts'
};

/** `answer` with its post's body grown back to `bodyLength`. */
const withBodyLength = (answer: unknown, bodyLength: number | undefined): unknown =>
  bodyLength === undefined || typeof answer !== 'object' ? answer : { ...answer, body: 'x'.repeat(bodyLength) };

describe('READ_ANSWER_CHECKS', () => {
  it('passes answers with the fields the apps read', () => {
    expect(check('bridge.get_post', ENTRY)).to.equal(undefined);
    expect(check('bridge.get_post', null)).to.equal(undefined);
    expect(check('bridge.get_ranked_posts', [ENTRY, { ...ENTRY, json_metadata: null }])).to.equal(undefined);
    expect(check('bridge.get_discussion', { 'alice/a-post': ENTRY })).to.equal(undefined);
    expect(check('database_api.get_dynamic_global_properties', DYNAMIC_GLOBAL_PROPERTIES)).to.equal(undefined);
    expect(check('database_api.find_accounts', { accounts: [ACCOUNT] })).to.equal(undefined);
    expect(check('database_api.find_savings_withdrawals', { withdrawals: [WITHDRAWAL] })).to.equal(undefined);
    expect(check('bridge.get_follow_list', [{ name: 'bob' }])).to.equal(undefined);
    expect(check('bridge.get_follow_list', null)).to.equal(undefined);
    expect(check('condenser_api.get_following', [{ follower: 'alice', following: 'bob', what: ['blog'] }])).to.equal(
      undefined
    );
  });

  it('passes answers that leave out what only some pages read', () => {
    const { head_block_number, total_vesting_fund_hive, total_vesting_shares } = DYNAMIC_GLOBAL_PROPERTIES;
    expect(
      check('database_api.get_dynamic_global_properties', {
        head_block_number,
        total_vesting_fund_hive,
        total_vesting_shares
      })
    ).to.equal(undefined);
    expect(check('database_api.find_accounts', { accounts: [{ name: 'alice', posting_json_metadata: '' }] })).to.equal(
      undefined
    );
    expect(check('database_api.find_accounts', { accounts: [] })).to.equal(undefined);
    expect(
      check('database_api.find_savings_withdrawals', {
        withdrawals: [{ from: 'alice', to: 'bob', amount: asset('1000'), request_id: 1 }]
      })
    ).to.equal(undefined);
    expect(check('condenser_api.get_following', [{ follower: 'alice', following: 'bob' }])).to.equal(undefined);
  });

  it('passes RC accounts whose max_rc is a number or a string of digits, and rejects any other', () => {
    const rcAccount = { account: 'alice', rc_manabar: { current_mana: '0', last_update_time: 0 } };
    expect(check('rc_api.find_rc_accounts', { rc_accounts: [{ ...rcAccount, max_rc: 1000 }] })).to.equal(undefined);
    expect(check('rc_api.find_rc_accounts', { rc_accounts: [{ ...rcAccount, max_rc: '1000000000000' }] })).to.equal(
      undefined
    );
    expect(check('rc_api.find_rc_accounts', { rc_accounts: [{ ...rcAccount, max_rc: 'lots' }] })).to.equal(
      'answer.rc_accounts[0].max_rc: not an integer'
    );
  });

  it('rejects global properties without members or with a non-numeric total_vesting_shares', () => {
    expect(check('database_api.get_dynamic_global_properties', {})).to.equal('answer.head_block_number: not a number');
    const { total_vesting_shares: _shares, ...withoutShares } = DYNAMIC_GLOBAL_PROPERTIES;
    expect(check('database_api.get_dynamic_global_properties', withoutShares)).to.equal(
      'answer.total_vesting_shares: not an asset'
    );
    expect(
      check('database_api.get_dynamic_global_properties', {
        ...DYNAMIC_GLOBAL_PROPERTIES,
        total_vesting_shares: { amount: 'lots', precision: 6, nai: '@@000000037' }
      })
    ).to.equal('answer.total_vesting_shares: not an asset');
    expect(
      check('database_api.get_dynamic_global_properties', { ...DYNAMIC_GLOBAL_PROPERTIES, total_vesting_shares: '1.000 VESTS' })
    ).to.equal('answer.total_vesting_shares: not an asset');
  });

  it('rejects a follow list that is a string', () => {
    expect(check('bridge.get_follow_list', 'bob')).to.equal('answer: not an array');
    expect(check('condenser_api.get_following', 'bob')).to.equal('answer: not an array');
  });

  it('rejects a savings-withdrawals list with empty entries', () => {
    expect(check('database_api.find_savings_withdrawals', { withdrawals: [WITHDRAWAL, {}] })).to.equal(
      'answer.withdrawals[1].from: not an account name'
    );
    expect(check('database_api.find_savings_withdrawals', { withdrawals: [null] })).to.equal(
      'answer.withdrawals[0]: not an object'
    );
  });

  it('rejects an account whose balance is not an asset', () => {
    expect(check('database_api.find_accounts', { accounts: [{ ...ACCOUNT, balance: '1.000 HIVE' }] })).to.equal(
      'answer.accounts[0].balance: not an asset'
    );
  });

  it('passes real answers with json_metadata of any JSON value and a body grown past 64 KB by edits', () => {
    expect(REAL_ANSWERS).to.have.length(6);
    for (const { method, bodyLength, answer } of REAL_ANSWERS) {
      const real = withBodyLength(answer, bodyLength);
      expect(check(method, real), method).to.equal(undefined);
      expect(check(REST_METHODS[method], real), REST_METHODS[method]).to.equal(undefined);
    }
    expect(check('bridge.get_ranked_posts', [ENTRY, { ...ENTRY, json_metadata: 7 }])).to.equal(undefined);
  });

  it("rejects a post whose author, permlink or body is not one the chain takes", () => {
    expect(check('bridge.get_post', { ...ENTRY, author: 'Not A Name' })).to.equal('answer.author: not an account name');
    expect(check('bridge.get_post', { ...ENTRY, permlink: '' })).to.equal('answer.permlink: not a permlink');
    expect(check('bridge.get_post', { ...ENTRY, body: 7 })).to.equal('answer.body: not a string');
  });

  it('rejects a feed or discussion with one bad entry', () => {
    expect(check('bridge.get_ranked_posts', [ENTRY, { ...ENTRY, title: 7 }])).to.equal('answer[1].title: not a string');
    expect(check('hivemind-api.rankedPosts', { posts: [] })).to.equal('answer: not an array');
    expect(check('bridge.get_discussion', { 'alice/a-post': { ...ENTRY, replies: 'none' } })).to.equal(
      'answer["alice/a-post"].replies: not an array'
    );
  });
});

describe('the read client with answer checks', () => {
  const answering = (answer: unknown): IReadTransport => ({
    request: async (request) => ({
      response: request.method === 'POST' ? { jsonrpc: '2.0', id: 1, result: answer } : answer
    })
  });
  const clientAnswering = (answer: unknown) =>
    createReadClient<
      Record<string, Record<string, (params?: unknown) => Promise<unknown>>>,
      Record<string, Record<string, (params?: unknown) => Promise<unknown>>>
    >({
      getConfig: () => ({
        chainId: 'beeab0de',
        apiEndpoint: 'https://api.example',
        restApiEndpoint: 'https://rest.example',
        timeoutMs: 1000
      }),
      transport: answering(answer),
      restApiDefinition: { 'hivemind-api': { rankedPosts: { urlPath: 'posts' } } },
      answerChecks: READ_ANSWER_CHECKS
    });

  it('returns an answer that passes its check', async () => {
    expect(await clientAnswering([ENTRY]).api.bridge.get_ranked_posts({})).to.deep.equal([ENTRY]);
  });

  it('rejects a JSON-RPC answer failing its check with InvalidAnswerError naming the node', async () => {
    const error = await clientAnswering('bob')
      .api.bridge.get_follow_list({})
      .catch((e: unknown) => e);

    expect(error).to.be.instanceOf(InvalidAnswerError);
    expect(error).to.include({
      method: 'bridge.get_follow_list',
      reason: 'answer: not an array',
      endpoint: 'https://api.example'
    });
  });

  it('rejects a REST answer failing its check, and the same of a client with another timeout', async () => {
    const client = clientAnswering([{ ...ENTRY, body: null }]);
    const error = await client.withTimeout(5000).restApi['hivemind-api'].rankedPosts({}).catch((e: unknown) => e);

    expect(error).to.be.instanceOf(InvalidAnswerError);
    expect(error).to.include({ method: 'hivemind-api.rankedPosts', endpoint: 'https://rest.example' });
  });

  it('returns the answer of a call without a check as it came', async () => {
    expect(await clientAnswering('anything').api.database_api.get_witness_schedule({})).to.equal('anything');
  });
});
