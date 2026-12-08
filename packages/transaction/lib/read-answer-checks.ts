import { checkAccountNameFormat } from '@hive/ui/lib/account-name-rules';
import type { TAnswerCheck } from './read-client';

/**
 * The longest post or reply body the chain takes, in UTF-16 code units: a transaction is at most
 * 64 KB, and a body never has more code units than UTF-8 bytes.
 */
export const MAX_POST_BODY_LENGTH = 65_536;

/** The chain's limit on a permlink, in characters. */
const MAX_PERMLINK_LENGTH = 255;

/** Checks `value` found at `at` (`'result.accounts[0]'`): `undefined`, or what is wrong with it. */
type TCheck = (value: unknown, at: string) => string | undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const string: TCheck = (value, at) => (typeof value === 'string' ? undefined : `${at}: not a string`);

const number: TCheck = (value, at) =>
  typeof value === 'number' && Number.isFinite(value) ? undefined : `${at}: not a number`;

const accountName: TCheck = (value, at) =>
  typeof value === 'string' && checkAccountNameFormat(value) === null ? undefined : `${at}: not an account name`;

// The chain takes any UTF-8 permlink, so old posts' permlinks do not all follow today's character set.
const permlink: TCheck = (value, at) =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_PERMLINK_LENGTH
    ? undefined
    : `${at}: not a permlink`;

const postBody: TCheck = (value, at) =>
  string(value, at) ??
  (typeof value === 'string' && value.length > MAX_POST_BODY_LENGTH
    ? `${at}: longer than ${MAX_POST_BODY_LENGTH}`
    : undefined);

const SATOSHIS = /^-?\d+$/;

/** An integer, or one as a string of digits as hived writes 64-bit integers. */
const integerOrDigits: TCheck = (value, at) =>
  Number.isInteger(value) || (typeof value === 'string' && SATOSHIS.test(value)) ? undefined : `${at}: not an integer`;
const NAI = /^@@\d{9}$/;

/** An asset in NAI form, `{ amount: '1000', precision: 3, nai: '@@000000021' }`. */
const asset: TCheck = (value, at) =>
  isRecord(value) &&
  typeof value.amount === 'string' &&
  SATOSHIS.test(value.amount) &&
  Number.isInteger(value.precision) &&
  typeof value.nai === 'string' &&
  NAI.test(value.nai)
    ? undefined
    : `${at}: not an asset`;

const optional =
  (check: TCheck): TCheck =>
  (value, at) =>
    value === undefined ? undefined : check(value, at);

const nullable =
  (check: TCheck): TCheck =>
  (value, at) =>
    value === null ? undefined : check(value, at);

const anyRecord: TCheck = (value, at) => (isRecord(value) ? undefined : `${at}: not an object`);

const anyArray: TCheck = (value, at) => (Array.isArray(value) ? undefined : `${at}: not an array`);

const arrayOf =
  (check: TCheck): TCheck =>
  (value, at) => {
    if (!Array.isArray(value)) return `${at}: not an array`;
    for (const [index, item] of value.entries()) {
      const problem = check(item, `${at}[${index}]`);
      if (problem !== undefined) return problem;
    }
    return undefined;
  };

const valuesOf =
  (check: TCheck): TCheck =>
  (value, at) => {
    if (!isRecord(value)) return `${at}: not an object`;
    for (const [key, item] of Object.entries(value)) {
      const problem = check(item, `${at}[${JSON.stringify(key)}]`);
      if (problem !== undefined) return problem;
    }
    return undefined;
  };

/** An object with (at least) `fields`, each passing its check. */
const object =
  (fields: Readonly<Record<string, TCheck>>): TCheck =>
  (value, at) => {
    if (!isRecord(value)) return `${at}: not an object`;
    for (const [key, check] of Object.entries(fields)) {
      const problem = check(value[key], `${at}.${key}`);
      if (problem !== undefined) return problem;
    }
    return undefined;
  };

const entry = object({
  author: accountName,
  permlink,
  category: string,
  title: string,
  body: postBody,
  created: string,
  children: number,
  json_metadata: optional(nullable(anyRecord)),
  active_votes: optional(anyArray),
  replies: optional(anyArray),
  stats: optional(anyRecord)
});

const post = nullable(entry);

const entryList = nullable(arrayOf(entry));

/** `bridge.get_discussion`: the entries keyed by `author/permlink`. */
const discussion = valuesOf(entry);

const profile = object({
  name: accountName,
  metadata: optional(anyRecord),
  stats: optional(anyRecord),
  post_count: optional(number),
  reputation: optional(number)
});

const followList = nullable(arrayOf(object({ name: accountName })));

const follows = arrayOf(object({ follower: accountName, following: accountName, what: optional(arrayOf(string)) }));

const unreadNotifications = nullable(object({ lastread: string, unread: number }));

// The vesting fund and shares turn every VESTS amount into HP, on every page of the wallet. The rest
// is read by some pages only, so it is checked where present.
const dynamicGlobalProperties = object({
  head_block_number: number,
  total_vesting_fund_hive: asset,
  total_vesting_shares: asset,
  time: optional(string),
  current_supply: optional(asset),
  current_hbd_supply: optional(asset),
  virtual_supply: optional(asset),
  hbd_interest_rate: optional(number)
});

const ACCOUNT_ASSETS = [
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
] as const;

// Pages that look accounts up by name (witnesses, proposals) read only some fields, so beyond the
// name each field is checked where present.
const account = object({
  name: accountName,
  json_metadata: optional(string),
  posting_json_metadata: optional(string),
  ...Object.fromEntries(ACCOUNT_ASSETS.map((field) => [field, optional(asset)]))
});

const accounts = object({ accounts: arrayOf(account) });

const rcAccounts = object({
  rc_accounts: arrayOf(
    object({ account: accountName, rc_manabar: optional(anyRecord), max_rc: optional(integerOrDigits) })
  )
});

const price = object({ base: asset, quote: asset });

const feedHistory = object({ current_median_history: price });

const savingsWithdrawals = object({
  withdrawals: arrayOf(
    object({
      from: accountName,
      to: accountName,
      amount: asset,
      request_id: number,
      complete: optional(string),
      memo: optional(string)
    })
  )
});

const answerCheck =
  (check: TCheck): TAnswerCheck =>
  (answer) =>
    check(answer, 'answer');

/**
 * The check of each read's answer (see `IReadClientOptions.answerChecks`): the fields the header, the
 * post page, the feeds and the wallet's balances page read, so an answer without them is a read error
 * rather than an exception during render. A REST read of hivemind answers what its JSON-RPC read does.
 */
export const READ_ANSWER_CHECKS: Readonly<Record<string, TAnswerCheck>> = Object.fromEntries(
  Object.entries({
    'bridge.get_post': post,
    'bridge.get_ranked_posts': entryList,
    'bridge.get_ranked_posts_v2': entryList,
    'bridge.get_account_posts': entryList,
    'bridge.get_account_posts_v2': entryList,
    'bridge.get_discussion': discussion,
    'bridge.get_discussion_v2': discussion,
    'bridge.get_profile': profile,
    'bridge.get_follow_list': followList,
    'bridge.unread_notifications': unreadNotifications,
    'condenser_api.get_following': follows,
    'condenser_api.get_followers': follows,
    'database_api.get_dynamic_global_properties': dynamicGlobalProperties,
    'database_api.find_accounts': accounts,
    'database_api.get_feed_history': feedHistory,
    'database_api.find_savings_withdrawals': savingsWithdrawals,
    'rc_api.find_rc_accounts': rcAccounts,
    'hivemind-api.post': post,
    'hivemind-api.rankedPosts': entryList,
    'hivemind-api.accountPosts': entryList,
    'hivemind-api.postDiscussion': discussion,
    'hivemind-api.accountProfile': profile,
    'hivemind-api.accountFollowList': followList,
    'hivemind-api.accountFollowing': follows,
    'hivemind-api.accountFollowers': follows,
    'hivemind-api.accountUnreadNotifications': unreadNotifications
  }).map(([method, check]) => [method, answerCheck(check)])
);
