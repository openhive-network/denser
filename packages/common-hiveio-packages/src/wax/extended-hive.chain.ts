import {
  TWaxApiRequest,
  RcAccount,
  GetDynamicGlobalPropertiesResponse,
  GetDynamicGlobalPropertiesRequest,
  type asset as AssetType,
  NaiAsset,
  transaction
} from '@hiveio/wax';

export interface SearchType {
  pattern: string;
  sort?: string;
  author?: string;
  limit?: number;
  observer?: string;
  start_author?: string;
  start_permlink?: string;
}

export interface FindSimilarParams {
  author: string;
  permlink: string;
  limit?: number;
  observer?: string;
}

export interface EntryBeneficiaryRoute {
  account: string;
  weight: number;
}

export interface EntryVote {
  voter: string;
  rshares: number;
}

/** The observer's vote on a post as the vote-free post reads give it; a removed vote reads 0 / 0. */
export interface EntryObserverVote {
  rshares: number;
  percent: number;
}

export interface EntryStat {
  flag_weight: number;
  gray: boolean;
  hide: boolean;
  total_votes: number;
  is_pinned?: boolean;
  muted_reasons?: number[];
  // added only when using optimistic update, not backend property
  _temporary?: boolean;
}
export interface IFollowList {
  name: string;
  blacklist_description: string;
  muted_list_description: string;
  //added only when using optimistic update, not backend property
  _temporary?: boolean;
}
/**
 * A post as the bridge post reads give it, in one of two shapes: the stock one with `active_votes`
 * (up to 1000 votes), or hivemind's vote-free one (`bridge.*_v2`, REST `votes=none`) with
 * `observer_vote` instead. The readers add `_observer` to a vote-free entry.
 */
export interface Entry {
  /** Absent on a vote-free entry. */
  active_votes?: EntryVote[];
  /** On a vote-free entry only: the vote of `_observer` on the post, or null when it has not voted. */
  observer_vote?: EntryObserverVote | null;
  /** The observer a vote-free entry was read as, whose vote `observer_vote` is; not a backend property. */
  _observer?: string;
  /** The length the node cut `body` at (REST `truncate-body`); not a backend property. */
  _bodyCutAt?: number;
  author: string;
  author_payout_value: string;
  author_reputation: number;
  author_role?: string;
  author_title?: string;
  beneficiaries: EntryBeneficiaryRoute[];
  blacklists: string[];
  body: string;
  category: string;
  children: number;
  community?: string;
  community_title?: string;
  created: string;
  total_votes?: number;
  curator_payout_value: string;
  depth: number;
  is_paidout: boolean;
  json_metadata: JsonMetadata;
  max_accepted_payout: string;
  net_rshares: number;
  parent_author?: string;
  parent_permlink?: string;
  payout: number;
  payout_at: string;
  pending_payout_value: string;
  percent_hbd: number;
  permlink: string;
  post_id: number;
  id?: number;
  promoted: string;
  reblogged_by?: string[];
  reblogs?: number;
  replies: Array<unknown>;
  stats?: EntryStat;
  title: string;
  updated: string;
  url: string;
  original_entry?: Entry;
  //added only when using optimistic update, not backend property
  _temporary?: boolean;
  _optimistic?: boolean;
  /** An optimistic entry whose transaction a block included; Hivemind has yet to index it */
  _confirmed?: boolean;
  /** A server seed sent without its body and body-derived metadata; the client fetches the post for them */
  _bodyWithheld?: boolean;
}

export interface JsonMetadata {
  image: string;
  links?: string[];
  flow?: {
    pictures: {
      caption: string;
      id: number;
      mime: string;
      name: string;
      tags: string[];
      url: string;
    }[];
    tags: string[];
  };
  images: string[];
  author: string | undefined;
  tags?: string[];
  description?: string | null;
  app?: string;
  canonical_url?: string;
  format?: string;
  original_author?: string;
  original_permlink?: string;
  summary?: string;
}

export interface Community {
  about: string;
  admins?: string[];
  avatar_url: string;
  created_at: string;
  description: string;
  flag_text: string;
  id: number;
  is_nsfw: boolean;
  lang: string;
  name: string;
  num_authors: number;
  num_pending: number;
  subscribers: number;
  sum_pending: number;
  settings?: object;
  team: string[][];
  title: string;
  type_id: number;
  context: {
    role: string;
    subscribed: Boolean;
    title: string;
    //  added only when using optimistic update, not backend property
    _temporary?: boolean;
  };
  // added only when using optimistic update, not backend property
  _temporary?: boolean;
}

export interface JsonMetadata {
  image: string;
  links?: string[];
  flow?: {
    pictures: {
      caption: string;
      id: number;
      mime: string;
      name: string;
      tags: string[];
      url: string;
    }[];
    tags: string[];
  };
  images: string[];
  author: string | undefined;
  tags?: string[];
  description?: string | null;
  app?: string;
  canonical_url?: string;
  format?: string;
  original_author?: string;
  original_permlink?: string;
  summary?: string;
}

export type FollowListType = 'follow_blacklist' | 'follow_muted' | 'blacklisted' | 'muted';

export interface IMarketStatistics {
  hbd_volume: NaiAsset;
  highest_bid: string;
  hive_volume: NaiAsset;
  latest: string;
  lowest_ask: string;
  percent_change: string;
}

export interface IWitness {
  created: string;
  id: number;
  total_missed: number;
  url: string;
  props: {
    account_creation_fee: NaiAsset;
    account_subsidy_budget: number;
    maximum_block_size: number;
  };
  hbd_exchange_rate: {
    base: NaiAsset;
    quote: NaiAsset;
  };
  available_witness_account_subsidies: number;
  running_version: string;
  owner: string;
  signing_key: string;
  last_hbd_exchange_update: string;
  votes: string;
  last_confirmed_block_num: number;
}

export interface IOrdersDataItem {
  created: string;
  hbd: number;
  hive: number;
  order_price: {
    base: NaiAsset;
    quote: NaiAsset;
  };
  real_price: string;
}
export interface IOrdersData {
  bids: IOrdersDataItem[];
  asks: IOrdersDataItem[];
}

export interface IOpenOrdersData {
  id: number;
  created: string;
  expiration: string;
  seller: string;
  orderid: number;
  for_sale: number;
  sell_price: {
    base: NaiAsset;
    quote: NaiAsset;
  };
}

export interface IRecentTradesData {
  date: string;
  current_pays: NaiAsset;
  open_pays: NaiAsset;
  maker: string;
  taker: string;
}

export type OwnerHistory = {
  account: string;
  id: number;
  last_valid_time: string;
  previous_owner_authority: {
    account_auths: unknown[];
    key_auths: [string, number][];
    weight_threshold: number;
  };
}[];

export interface IGetProposalsParams {
  start: Array<number | string>;
  limit: number;
  order: 'by_creator' | 'by_total_votes' | 'by_start_date' | 'by_end_date';
  order_direction: 'descending' | 'ascending';
  status: 'all' | 'inactive' | 'active' | 'votable' | 'expired';
  last_id?: number;
}

export interface IProposal {
  creator: string;
  daily_pay: {
    amount: string;
    nai: string;
    precision: number;
  };
  end_date: string;
  id: number;
  permlink: string;
  proposal_id: number;
  receiver: string;
  start_date: string;
  status: string;
  subject: string;
  total_votes: string;
}

export type SavingsWithdrawals = {
  withdrawals: {
    amount: AssetType;
    complete: Date;
    from: string;
    id: number;
    memo: string;
    request_id: number;
    to: string;
  }[];
};

export interface IVote {
  percent: number;
  reputation: number;
  rshares: number;
  time: string;
  timestamp?: number;
  voter: string;
  weight: number;
  reward?: number;
}

export interface BlogEntry {
  blog: string;
  entry_id: number;
  author: string;
  permlink: string;
  reblogged_on: string;
}

export interface IWitnessSchedule {
  id: number;
  current_virtual_time: string;
  next_shuffle_block_num: number;
  current_shuffled_witnesses: string[];
  num_scheduled_witnesses: number;
  elected_weight: number;
  timeshare_weight: number;
  miner_weight: number;
  witness_pay_normalization_factor: number;
  median_props: {
    account_creation_fee: NaiAsset;
    account_subsidy_budget: number;
    account_subsidy_decay: number;
    maximum_block_size: number;
    hbd_interest_rate: number;
  };
  majority_version: string;
  max_voted_witnesses: number;
  max_miner_witnesses: number;
  max_runner_witnesses: number;
  hardfork_required_witnesses: number;
  min_witness_account_subsidy_decay: number;
}

export interface IFeedHistory {
  current_median_history: {
    base: NaiAsset;
    quote: NaiAsset;
  };
  market_median_history: {
    base: NaiAsset;
    quote: NaiAsset;
  };
  price_history: [
    {
      base: NaiAsset;
      quote: NaiAsset;
    }
  ];
}

export interface IRewardFund {
  recent_claims: string;
  reward_balance: string;
}

export interface WithdrawRoute {
  auto_vest: boolean;
  from_account: string;
  id: number;
  percent: number;
  to_account: string;
}

export interface IConversionRequest {
  amount: string;
  conversion_date: string;
  id: number;
  owner: string;
  requestid: number;
}

export interface SavingsWithdrawRequest {
  id: number;
  from: string;
  to: string;
  memo: string;
  request_id: number;
  amount: string;
  complete: string;
}

export class VerifySignaturesParams {
  hash!: string;
  signatures!: string[];
  required_other!: string[];
  required_active!: string[];
  required_owner!: string[];
  required_posting!: string[];
}

export class VerifySignaturesResponse {
  public valid!: boolean;
}

/**
 * Vesting delegation from database_api.list_vesting_delegations
 * Uses NaiAsset format for vesting_shares
 */
export interface IVestingDelegation {
  id: number;
  delegatee: string;
  delegator: string;
  min_delegation_time: string;
  vesting_shares: NaiAsset;
}

export interface IListVestingDelegationsParams {
  start: [string, string];
  limit: number;
  order: 'by_delegation';
}

export interface IListVestingDelegationsResponse {
  delegations: IVestingDelegation[];
}

/**
 * Removed delegation whose vesting shares return to the delegator at `expiration`,
 * from database_api.find_vesting_delegation_expirations
 */
export interface IVestingDelegationExpiration {
  id: number;
  delegator: string;
  vesting_shares: NaiAsset;
  expiration: string;
}

export interface IFindVestingDelegationExpirationsParams {
  account: string;
}

export interface IFindVestingDelegationExpirationsResponse {
  delegations: IVestingDelegationExpiration[];
}

export interface IFindOwnerHistoriesParams {
  owner: string;
}

export interface IFindOwnerHistoriesResponse {
  owner_auths: OwnerHistory;
}

/** The part of `database_api.get_config` the app reads; durations are in microseconds */
export interface IChainProtocolConfig {
  HIVE_OWNER_AUTH_RECOVERY_PERIOD: number | string;
}

export interface IListProposalVotesParams {
  start: (string | number)[];
  limit: number;
  order: 'by_voter_proposal' | 'by_proposal_voter';
  order_direction: 'ascending' | 'descending';
  status: 'all' | 'votable' | 'active' | 'inactive' | 'expired';
}

export interface IListProposalVotesResponse {
  proposal_votes: IProposalVote[];
}

export type OpType =
  | 'claim_reward_balance_operation'
  | 'transfer_operation'
  | 'transfer_from_savings_operation'
  | 'transfer_to_savings_operation'
  | 'interest_operation'
  | 'cancel_transfer_from_savings_operation'
  | 'fill_order_operation'
  | 'transfer_to_vesting_operation'
  | 'curation_reward_operation'
  | 'author_reward_operation'
  | 'producer_reward_operation'
  | 'comment_reward_operation'
  | 'comment_benefactor_reward_operation'
  | 'interest_operation'
  | 'proposal_pay_operation'
  | 'sps_fund_operation'
  | 'transfer_operation'
  | 'withdraw_vesting_operation';

export type IAuthorReward = {
  author: string;
  curators_vesting_payout: string;
  hbd_payout: string;
  hive_payout: string;
  payout_must_be_claimed: boolean;
  permlink: string;
  vesting_payout: string;
  author_rewards?: string;
  beneficiary_payout_value?: string;
  curator_payout_value?: string;
  payout?: string;
  reward?: string;
  total_payout_value?: string;
  curator?: string;
};
export type ICurationReward = {
  author_rewards: string;
  beneficiary_payout_value: string;
  curator_payout_value: string;
  payout: string;
  total_payout_value: string;
  reward: string;
  curator: string;
  author?: string;
  curators_vesting_payout?: string;
  hbd_payout?: string;
  hive_payout?: string;
  payout_must_be_claimed?: boolean;
  permlink?: string;
  vesting_payout?: string;
};

export interface HiveOperation {
  block: number;
  trx_id: string | null;
  op_pos: number;
  op_type_id: number;
  timestamp: Date;
  virtual_op: boolean;
  operation_id: number;
  trx_in_block: number;
  op: {
    type: string;
    value: {
      open_pays?: NaiAsset;
      current_pays?: NaiAsset;
      owner?: string;
      is_saved_into_hbd_balance?: boolean;
      interest: NaiAsset;
      request_id?: number;
      amount?: NaiAsset;
      from?: string;
      memo?: string;
      to?: string;
      account?: string;
      reward_hbd?: NaiAsset;
      reward_hive?: NaiAsset;
      reward_vests?: NaiAsset;
      vesting_shares?: string;
      author?: string;
      producer?: string;
      curator?: string;
      seller?: string;
      permlink?: string;
      voter?: string;
      weight?: number;
      body?: string;
      json_metadata?: string;
      parent_author?: string;
      parent_permlink?: string;
      title?: string;
      required_posting_auths?: string[];
      required_auths?: string[];
      id?: string;
      json?: string;
      message?: string;
      'org-op-id'?: string;
      perspective?: 'incoming' | 'outgoing';
      current_owner?: string;
      open_owner?: string;
      reward: NaiAsset;
      vesting_payout: NaiAsset;
      hbd_payout: NaiAsset;
      hive_payout: NaiAsset;
    };
  };
}

export type AccountRewardsHistory = [
  number,
  {
    trx_id: string;
    block: number;
    trx_in_block: number;
    op_in_trx: number;
    virtual_op: boolean;
    timestamp: string;
    op: ['author_reward' | 'curation_reward', IAuthorReward | ICurationReward];
  }
];

export interface IProposalVote {
  id: number;
  proposal: IProposal;
  voter: string;
}

export interface IAccountReputations {
  account: string;
  reputation: number;
}

export interface IMarketCandlestickDataItem {
  hive: {
    high: number;
    low: number;
    open: number;
    close: number;
    volume: number;
  };
  id: number;
  non_hive: {
    high: number;
    low: number;
    open: number;
    close: number;
    volume: number;
  };
  open: string;
  seconds: number;
}

// database_api list_limit_orders types
export interface IListLimitOrdersParams {
  start: [string, number];
  limit: number;
  order: 'by_price' | 'by_account';
}

export interface IListLimitOrdersResponse {
  orders: IOpenOrdersData[];
}

export interface ITrendingTag {
  comments: number;
  name: string;
  top_posts: number;
  total_payouts: string;
}

export interface IFollow {
  follower: string;
  following: string;
  what: string[];
  //added only when using optimistic update, not backend property
  _temporary?: boolean;
}

export interface ICollateralizedConversionRequest {
  collateral_amount: string;
  conversion_date: string;
  converted_amount: string;
  id: number;
  owner: string;
  requestid: number;
}

interface IWitnessVote {
  id: number;
  witness: string;
  account: string;
}

export interface IListWitnessVotes {
  votes: IWitnessVote[];
}

export interface IVoteListItem {
  id: number;
  voter: string;
  author: string;
  permlink: string;
  weight: string;
  rshares: number;
  vote_percent: number;
  last_update: string;
  num_changes: number;
  // added only when using optimistic update, not backend property
  _temporary: boolean;
}

export interface IAccountNotification {
  date: string;
  /** hivemind's (and lite_social's) time-ordered id; nodes send it as a string, past 2^53. */
  id?: number | string;
  msg: string;
  score: number;
  type: string;
  url: string;
}

export interface IGetPostHeader {
  author: string;
  permlink: string;
  category: string;
  depth: number;
}

export interface IAccountRelationship {
  follows: boolean;
  ignores: boolean;
  is_blacklisted: boolean;
  follows_blacklists: boolean;
}

export interface IUnreadNotifications {
  lastread: string;
  unread: number;
}

export interface EntryBeneficiaryRoute {
  account: string;
  weight: number;
}

export interface EntryVote {
  voter: string;
  rshares: number;
}

export interface EntryStat {
  flag_weight: number;
  gray: boolean;
  hide: boolean;
  total_votes: number;
  is_pinned?: boolean;
}

export type Badge = {
  name: string;
  state: string;
  type: string;
  id: string;
  title: string;
  url: string;
};

export interface PostsSearchParams {
  q: string;
  truncate?: number;
  result_limit?: number;
  full_posts?: number;
  observer?: string;
}

export interface PostsSimilarParams {
  author: string;
  permlink: string;
  truncate?: number;
  result_limit?: number;
  full_posts?: number;
  observer?: string;
}

export interface PostsByIdsParams {
  posts: Array<{ author: string; permlink: string }>;
  truncate?: number;
  observer?: string;
}

export interface SimilarPostsParams {
  author: string;
  permlink: string;
  truncate?: number;
  result_limit?: number;
  full_posts?: number;
  observer?: string;
}

// Stub entry type for posts with only author/permlink
export interface PostStub {
  author: string;
  permlink: string;
}

// Mixed response type for new API endpoints
export type MixedPostsResponse = Array<Entry | PostStub>;

export interface ApiTag {
  description: string;
  name: string;
}

export interface HivesenseStatusResponse {
  externalDocs: {
    description: string;
    url: string;
  };
  info: {
    description: string;
    title: string;
    version: string;
    license: {
      name: string;
      url: string;
    };
  };
  paths: unknown;
  servers: string[];
  tags: ApiTag[];
}

export interface IDirectDelegation {
  rc_direct_delegations: {
    delegated_rc: number;
    from: string;
    to: string;
  }[];
}

export interface IProfileStats {
  rank: number;
  following: number;
  followers: number;
}

export interface IProfileMetadata {
  profile?: {
    name?: string;
    about?: string;
    website?: string;
    location?: string;
    cover_image?: string;
    profile_image?: string;
    blacklist_description?: string;
    muted_list_description?: string;
  };
}

export interface IProfile {
  id: number;
  name: string;
  created: string;
  active: string;
  post_count: number;
  reputation: number;
  blacklists: string[];
  stats: IProfileStats;
  metadata: IProfileMetadata;
  context?: {
    followed: boolean;
  };
}

export interface GetOperationsByAccountParams {
  'account-name'?: string;
  'observer-name'?: string;
  'operation-types'?: string;
  page?: number;
  'page-size'?: number;
  'data-size-limit'?: number;
  'from-block'?: string;
  'to-block'?: string;
}

export interface IGetOperationsByAccountResponse {
  total_operations: number;
  total_pages: number;
  block_range: {
    from: number;
    to: number;
  };
  operations_result: HiveOperation[];
}

/**
 * `lite.get_info`: the capability probe of a node serving lite posts natively. A node without
 * that support answers the call with a JSON-RPC error.
 */
export interface ILiteApiInfo {
  version: string;
  modes: string[];
  render_base: string;
  /**
   * Custom_json ids of the lite apps the node reads, e.g. `{ posts: 'lite_posts' }`; `social` is
   * set where the node indexes lite social ops (follows, mutes, reblogs, subscriptions, profiles).
   */
  apps: { posts: string; social?: string };
  methods: string[];
}

/**
 * `lite.get_profile`: the profile of a lite account (`name` is its `did:lite:<name>`) or of a Hive
 * account. `lite` is set for an account with a role in the lite system, e.g. a gate account, whose
 * `gateway_url` is the public URL its gateway registered (null or absent when none is known).
 */
export interface ILiteProfile extends IProfile {
  lite?: { gateway?: boolean; gateway_url?: string | null; pools?: unknown[] };
}

/** A row of `lite.get_followers` / `lite.get_following`: a lite identity is named by its DID. */
export interface ILiteFollow {
  follower: string;
  following: string;
  what: string[];
}

/** `lite.get_follow_count`: the counts include lite followers and follows. */
export interface ILiteFollowCount {
  account: string;
  follower_count: number;
  following_count: number;
}

/** The params of `lite.get_followers` / `lite.get_following`; `account` and `start` may be DIDs. */
export interface ILiteFollowParams {
  account: string;
  start: string | null;
  type: string;
  limit: number;
}

/**
 * The params of `lite.account_notifications`: hivemind's. `account` may be a DID; `last_id` (exclusive)
 * pages hivemind's and lite rows alike, whose ids share one time-ordered range.
 */
export interface ILiteNotificationsParams {
  account: string;
  last_id?: number | string;
  limit: number;
}

type TBridgeApi = {
  get_post_header: TWaxApiRequest<{ author: string; permlink: string }, IGetPostHeader>;
  get_ranked_posts: TWaxApiRequest<
    {
      sort: string;
      tag: string;
      start_author: string;
      start_permlink: string;
      limit: number;
      observer: string;
    },
    Entry[] | null
  >;
  get_account_posts: TWaxApiRequest<
    {
      sort: string;
      account: string;
      start_author: string;
      start_permlink: string;
      limit: number;
      observer: string;
    },
    Entry[] | null
  >;
  get_post: TWaxApiRequest<{ author: string; permlink: string; observer: string }, Entry | null>;
  account_notifications: TWaxApiRequest<
    { account: string; lastId?: number; limit: number },
    IAccountNotification[] | null
  >;
  get_discussion: TWaxApiRequest<
    { author: string; permlink: string; observer?: string },
    Record<string, Entry> | null
  >;
  get_community: TWaxApiRequest<{ name: string; observer?: string }, Community | null>;
  list_community_roles: TWaxApiRequest<{ community: string }, string[][] | null>;
  list_communities: TWaxApiRequest<
    { sort: string; query?: string | null; observer: string },
    Community[] | null
  >;
  normalize_post: TWaxApiRequest<{ post: Entry }, Entry | null>;
  list_all_subscriptions: TWaxApiRequest<{ account: string }, string[][] | null>;
  list_subscribers: TWaxApiRequest<{ community: string }, string[][] | null>;
  unread_notifications: TWaxApiRequest<{ account: string }, IUnreadNotifications | null>;
  get_relationship_between_accounts: TWaxApiRequest<string[], IAccountRelationship | null>;
  get_follow_list: TWaxApiRequest<{ observer: string; follow_type: FollowListType }, IFollowList[]>;
  does_user_follow_any_lists: TWaxApiRequest<{ observer: string }, boolean>;
  get_profile: TWaxApiRequest<{ account: string; observer?: string }, IProfile | null>;
};

/** The params a vote-free post read takes besides its stock counterpart's: how many top votes (0–10) to list. */
interface IVoteFreeParams {
  top_votes?: number;
}

type TBridgePostsApi = Pick<
  TBridgeApi,
  'get_discussion' | 'get_post' | 'get_ranked_posts' | 'get_account_posts'
> & {
  /** The vote-free counterparts of the post reads (hivemind's `*_v2`): their entries carry `observer_vote`, no `active_votes`. */
  get_ranked_posts_v2: TWaxApiRequest<
    {
      sort: string;
      tag: string;
      start_author: string;
      start_permlink: string;
      limit: number;
      observer: string;
    } & IVoteFreeParams,
    Entry[] | null
  >;
  get_account_posts_v2: TWaxApiRequest<
    {
      sort: string;
      account: string;
      start_author: string;
      start_permlink: string;
      limit: number;
      observer: string;
    } & IVoteFreeParams,
    Entry[] | null
  >;
  get_post_v2: TWaxApiRequest<{ author: string; permlink: string; observer: string } & IVoteFreeParams, Entry | null>;
  get_discussion_v2: TWaxApiRequest<
    { author: string; permlink: string; observer?: string } & IVoteFreeParams,
    Record<string, Entry> | null
  >;
};

export type ExtendedNodeApi = {
  /**
   * The `bridge` post reads, answered with lite posts under their lite identity: `author` (and
   * `parent_author`, the `get_discussion` keys and `replies`) is `did:lite:<name>`.
   */
  lite: TBridgePostsApi & {
    get_info: TWaxApiRequest<Record<string, never>, ILiteApiInfo>;
    get_profile: TWaxApiRequest<{ account: string; observer?: string }, ILiteProfile | null>;
    get_followers: TWaxApiRequest<ILiteFollowParams, ILiteFollow[]>;
    get_following: TWaxApiRequest<ILiteFollowParams, ILiteFollow[]>;
    get_follow_count: TWaxApiRequest<{ account: string }, ILiteFollowCount>;
    list_subscribers: TWaxApiRequest<{ community: string; last?: string; limit?: number }, string[][] | null>;
    list_all_subscriptions: TWaxApiRequest<{ account: string }, string[][] | null>;
    account_notifications: TWaxApiRequest<ILiteNotificationsParams, IAccountNotification[] | null>;
    unread_notifications: TWaxApiRequest<{ account: string }, IUnreadNotifications | null>;
    lookup_accounts: TWaxApiRequest<{ prefix: string; limit?: number }, string[]>;
  };
  bridge: TBridgeApi & TBridgePostsApi;
  market_history_api: {
    get_ticker: TWaxApiRequest<Record<string, never>, IMarketStatistics>;
    get_order_book: TWaxApiRequest<{ limit: number }, IOrdersData>;
    get_trade_history: TWaxApiRequest<{ start: string; end: string; limit: number }, { trades: IRecentTradesData[] }>;
    get_recent_trades: TWaxApiRequest<{ limit: number }, { trades: IRecentTradesData[] }>;
  };
  rc_api: {
    find_rc_accounts: TWaxApiRequest<string[], { rc_accounts: RcAccount[] }>;
    list_rc_direct_delegations: TWaxApiRequest<{ limit: number; start: [string, string] }, IDirectDelegation>;
  };
  condenser_api: { /* XXX: Temporary until we resolve follow_api not working for those methods: */
    get_reblogged_by: TWaxApiRequest<[ /* author: */ string /*; permlink: */, string ], string[]>;
    get_followers: TWaxApiRequest<
      [ /* account: */ string /*; start: */, string /*; type: */, string /*; limit: */, number ],
      IFollow[]
    >;
    get_following: TWaxApiRequest<
      [ /* account: */ string /*; start: */, string /*; type: */, string /*; limit: */, number ],
      IFollow[]
    >;
  };
  database_api: {
    list_proposals: TWaxApiRequest<Partial<IGetProposalsParams>, { proposals: IProposal[] }>;
    find_savings_withdrawals: TWaxApiRequest<{ account: string }, SavingsWithdrawals>;
    get_dynamic_global_properties: TWaxApiRequest<
      GetDynamicGlobalPropertiesRequest,
      GetDynamicGlobalPropertiesResponse
    >;
    get_feed_history: TWaxApiRequest<void, IFeedHistory>;
    lookup_accounts: TWaxApiRequest<(string | number)[], string[]>;
    get_reward_fund: TWaxApiRequest<string[], IRewardFund>;
    get_withdraw_routes: TWaxApiRequest<string[], WithdrawRoute[]>;
    get_conversion_requests: TWaxApiRequest<string[], IConversionRequest[]>;
    get_savings_withdraw_from: TWaxApiRequest<string[], SavingsWithdrawRequest[]>;
    verify_signatures: {
      params: VerifySignaturesParams;
      result: VerifySignaturesResponse;
    };
    get_trending_tags: TWaxApiRequest<(string | number)[], ITrendingTag[]>;
    get_collateralized_conversion_requests: TWaxApiRequest<string[], ICollateralizedConversionRequest[]>;
    list_witness_votes: TWaxApiRequest<{ start: string[]; limit: number; order: string }, IListWitnessVotes>;
    list_witnesses: TWaxApiRequest<
      { start: [number, string] | [string] | string; limit: number; order: 'by_name' | 'by_vote_name' | 'by_schedule_time' },
      { witnesses: IWitness[] }
    >;
    list_votes: TWaxApiRequest<
      {
        start: [string, string, string] | null;
        limit: number;
        order: 'by_comment_voter' | 'by_voter_comment';
      },
      { votes: IVoteListItem[] }
    >;
    list_vesting_delegations: TWaxApiRequest<IListVestingDelegationsParams, IListVestingDelegationsResponse>;
    find_vesting_delegation_expirations: TWaxApiRequest<
      IFindVestingDelegationExpirationsParams,
      IFindVestingDelegationExpirationsResponse
    >;
    get_witness_schedule: TWaxApiRequest<Record<string, never>, IWitnessSchedule>;
    list_limit_orders: TWaxApiRequest<IListLimitOrdersParams, IListLimitOrdersResponse>;
    find_owner_histories: TWaxApiRequest<IFindOwnerHistoriesParams, IFindOwnerHistoriesResponse>;
    get_config: TWaxApiRequest<Record<string, never>, IChainProtocolConfig>;
    list_proposal_votes: TWaxApiRequest<IListProposalVotesParams, IListProposalVotesResponse>;
  };
  network_broadcast_api: {
    broadcast_transaction: TWaxApiRequest<transaction[], transaction>;
  };
  transaction_status_api: {
    find_transaction: TWaxApiRequest<
      { transaction_id: string; expiration?: string },
      { status: string; block_num?: number; rc_cost?: number }
    >;
  };
  'search-api': {
    find_text: TWaxApiRequest<SearchType, Entry[]>;
    /** `find_text` without votes (hivemind's `find_text_v2`): its entries carry `observer_vote`, no `active_votes`. */
    find_text_v2: TWaxApiRequest<SearchType & IVoteFreeParams, Entry[]>;
    /** Posts lexically similar to @author/permlink, ranked by hivemind's BM25 index. */
    find_similar: TWaxApiRequest<FindSimilarParams, Entry[]>;
  };
};

type TEmptyReq = {};
export interface HivesenseEndpointsPostsSearchParams {
  /** Search query text for semantic similarity, e.g. `"vector databases"` */
  q: string;
  /**
   * Body truncation length (0 = full content, >0 = truncate to N chars)
   * @default 0
   */
  truncate?: number;
  /**
   * Total number of posts (full + stub) to return
   * @min 1
   * @max 1000
   * @default 100
   */
  result_limit?: number;
  /**
   * How many of the top results should include full post data
   * @min 0
   * @max 50
   * @default 10
   */
  full_posts?: number;
  /**
   * Hive account whose mute lists etc. will be respected
   * @default ""
   */
  observer?: string;
}

export interface HivesenseEndpointsPostsSimilarParams {
  /**
   * Controls the length of returned post bodies in the results. When set to 0,
   * returns complete post content. Any other positive value will truncate the
   * post body to that many characters. Useful for generating previews or
   * reducing response size. Maximum value is 65535 characters.
   * @min 0
   * @max 65535
   * @default 0
   * @example 20
   */
  truncate?: number;
  /**
   * Total number of posts (full + stub) to return. Must be between
   * 1 and 1000. The posts are returned in order of similarity, with the most
   * similar posts first. Setting a lower limit can improve response times
   * and reduce data transfer.
   * @min 1
   * @max 1000
   * @default 100
   * @example 100
   */
  result_limit?: number;
  /**
   * How many of the top results should include full post data. Any
   * remaining posts (up to result_limit) will be stub entries with only
   * author & permlink. Set this to the size of your first page of results.
   * @min 0
   * @max 50
   * @default 10
   * @example 10
   */
  full_posts?: number;
  /**
   * Optional Hive account name with blacklists that will be used to filter the
   * results. When provided, any posts from authors in the observer
   * blacklist will be excluded from the results. Leave empty to disable
   * blacklist filtering. Useful for content moderation and personalization.
   * @default ""
   * @example "hive.blog"
   */
  observer?: string;
  /**
   * The Hive username of the post author. This is the account name that
   * created the original post for which you want to find similar content.
   * Must be a valid Hive account name.
   * @example "bue-witness"
   */
  author: string;
  /**
   * The unique permlink identifier of the post. This is the URL-friendly
   * version of the post title that appears in the post URL on Hive.
   * Together with the author name, it uniquely identifies the post.
   * @example "my-blog-post"
   */
  permlink: string;
}

export interface HivesenseEndpointsAuthorsSearchParams {
  /**
   * Topic or theme to search for. Authors whose posts are semantically related to this topic will be returned.
   * @example "Make witness node secure against hackers attack and emergency situations"
   */
  topic: string;
  /**
   * Maximum number of authors to return (1-100).
   * @min 1
   * @max 100
   * @default 10
   * @example 10
   */
  result_limit?: number;
  /**
   * Observer (hive account name) whose settings (such as muted lists) are used to filter out excluded posts from the search results
   * @default ""
   */
  observer?: string;
}

export interface HivesenseEndpointsPostsByIdsPayload {
  /**
   * Array of post identifiers. Each item must have both 'author'
   * and 'permlink' fields. Maximum 50 posts per request.
   * @maxItems 50
   * @minItems 1
   * @example [{"author":"bue-witness","permlink":"my-first-post"},{"author":"another-user","permlink":"interesting-topic"}]
   */
  posts: {
    /** The Hive username of the post author */
    author: string;
    /** The unique permlink identifier of the post */
    permlink: string;
  }[];
  /**
   * Body truncation length. 0 returns full content, positive values
   * truncate to N characters. Useful for preview mode.
   * @min 0
   * @max 65535
   * @default 0
   */
  truncate?: number;
  /**
   * Optional Hive account whose mute lists and blacklists will be
   * applied to filter results. Leave empty to disable filtering.
   * @default ""
   */
  observer?: string;
}

export interface HivesenseEndpointsPostsByIdsQueryParams {
  /**
   * URL-encoded JSON array of post identifiers. Each object must have
   * 'author' and 'permlink' fields. Maximum 10 posts for GET requests.
   * @example "[{"author":"bue-witness","permlink":"my-post"}]"
   */
  posts: string;
  /**
   * Body truncation length (0 = full content)
   * @min 0
   * @max 65535
   * @default 0
   */
  truncate?: number;
  /**
   * Optional Hive account for filtering
   * @default ""
   */
  observer?: string;
}

export interface HiveOpTypeSchema {
  op_type_id: number;
  operation_name: string;
  is_virtual: boolean;
}

/** An HP delegation as balance-api lists it; `amount` is VESTS satoshis (6 implied decimals). */
export interface BalanceApiDelegation {
  amount: string;
  operation_id: string;
  /** Block of the delegation's latest `delegate_vesting_shares_operation` */
  block_num: number;
}

export interface BalanceApiIncomingDelegation extends BalanceApiDelegation {
  delegator: string;
}

export interface BalanceApiOutgoingDelegation extends BalanceApiDelegation {
  delegatee: string;
}

/** balance-api's delegations of an account, each list sorted by amount, largest first. */
export interface BalanceApiAccountDelegations {
  outgoing_delegations: BalanceApiOutgoingDelegation[];
  incoming_delegations: BalanceApiIncomingDelegation[];
}

/**
 * What the DHF has paid one proposal so far, as balance-api's proposal payments list it. A proposal
 * never paid (or that does not exist) has a zero `total_paid`, `payment_count` 0 and null
 * `receiver`, payment blocks and times.
 */
export interface BalanceApiProposalPaymentTotals {
  proposal_id: number;
  receiver: string | null;
  /** HBD, `amount` in satoshis */
  total_paid: NaiAsset;
  payment_count: number;
  first_payment_block: number | null;
  first_payment_time: string | null;
  last_payment_block: number | null;
  last_payment_time: string | null;
}

/** A witness's voter as the block explorer's hafbe-api lists it; VESTS in satoshis, `vests` being own and proxied together. */
export interface HafbeWitnessVoter {
  voter_name: string;
  vests: string;
  account_vests: string;
  proxied_vests: string;
  /** When the vote was cast */
  timestamp: string;
}

/** A page of a witness's voters from hafbe-api, with the count of all of them and of their pages. */
export interface HafbeWitnessVoters {
  total_votes: number;
  total_pages: number;
  voters: HafbeWitnessVoter[];
}

/** Paging and observer of a hivemind REST post list: `page-size` posts after `start-author`/`start-permlink`. */
export interface HivemindRestPostPage {
  'page-size'?: number;
  'start-author'?: string;
  'start-permlink'?: string;
  observer?: string;
  /** `none` and `summary` answer in the vote-free shape (see `Entry`); `full`, the default, with `active_votes`. */
  votes?: 'none' | 'summary' | 'full';
  /** Cuts each post's body at this many characters. */
  'truncate-body'?: number;
}

/** Paging of a hivemind REST follower / following list: `page-size` accounts from `start` on. */
export interface HivemindRestFollowPage {
  'account-name': string;
  type?: string;
  'page-size'?: number;
  start?: string;
}

/** A post's vote as hivemind REST lists it: database_api's vote, `weight` and `rshares` as decimal strings. */
export interface HivemindRestPostVote {
  voter: string;
  author: string;
  permlink: string;
  weight: string;
  rshares: string;
  vote_percent: number;
  last_update: string;
  num_changes: number;
}

export type ExtendedRestApi = {
  'hivesense-api': {
    params: undefined;
    result: HivesenseStatusResponse;
    posts: {
      search: {
        result: MixedPostsResponse;
        params: HivesenseEndpointsPostsSearchParams & TEmptyReq & {};
      };
      author: {
        permlink: {
          similar: {
            result: Entry[];
            params: HivesenseEndpointsPostsSimilarParams &
              TEmptyReq & {
                /** The Hive username of the post author. This is the account name that
created the original post for which you want to find similar content.
Must be a valid Hive account name.
 */
                author: string;

                /** The unique permlink identifier of the post. This is the URL-friendly
version of the post title that appears in the post URL on Hive.
Together with the author name, it uniquely identifies the post.
 */
                permlink: string;
              };
          };
        };
      };
      byIds: {
        result: Entry[];
        params: TEmptyReq & HivesenseEndpointsPostsByIdsPayload & {};
      };
      byIdsQuery: {
        result: string;
        params: HivesenseEndpointsPostsByIdsQueryParams & TEmptyReq & {};
      };
    };
    authors: {
      search: {
        result: string;
        params: HivesenseEndpointsAuthorsSearchParams & TEmptyReq & {};
      };
    };
  };
  'hivemind-api': {
    accountsOperations: {
      params: GetOperationsByAccountParams;
      result: IGetOperationsByAccountResponse;
    };
    rankedPosts: {
      params: HivemindRestPostPage & { sort: string; tag?: string };
      result: Entry[] | null;
    };
    post: {
      params: { author: string; permlink: string; observer?: string } & Pick<HivemindRestPostPage, 'votes'>;
      result: Entry | null;
    };
    postVotes: {
      params: { author: string; permlink: string; 'page-size'?: number; 'start-voter'?: string };
      result: HivemindRestPostVote[];
    };
    postDiscussion: {
      params: { author: string; permlink: string; observer?: string } & Pick<HivemindRestPostPage, 'votes'>;
      result: Record<string, Entry> | null;
    };
    postHeader: {
      params: { author: string; permlink: string };
      result: IGetPostHeader;
    };
    postRebloggedBy: {
      params: { author: string; permlink: string };
      result: string[];
    };
    accountPosts: {
      params: HivemindRestPostPage & { 'account-name': string; sort: string; community?: string };
      result: Entry[] | null;
    };
    accountProfile: {
      params: { 'account-name': string; observer?: string };
      result: IProfile | null;
    };
    accountFollowers: {
      params: HivemindRestFollowPage;
      result: IFollow[];
    };
    accountFollowing: {
      params: HivemindRestFollowPage;
      result: IFollow[];
    };
    accountNotifications: {
      params: { 'account-name': string; 'page-size'?: number; 'last-id'?: number };
      result: IAccountNotification[] | null;
    };
    accountUnreadNotifications: {
      params: { 'account-name': string; 'min-score'?: number };
      result: IUnreadNotifications | null;
    };
    accountFollowList: {
      params: { 'account-name': string; type: FollowListType };
      result: IFollowList[];
    };
    accountFollowsAnyLists: {
      params: { 'account-name': string };
      result: boolean;
    };
    accountSubscriptions: {
      params: { 'account-name': string };
      result: string[][] | null;
    };
    communities: {
      params: { sort: string; query?: string; observer?: string; 'page-size'?: number; last?: string };
      result: Community[] | null;
    };
    community: {
      params: { name: string; observer?: string };
      result: Community | null;
    };
    communityRoles: {
      params: { name: string; 'page-size'?: number; last?: string };
      result: string[][] | null;
    };
    communitySubscribers: {
      params: { name: string; 'page-size'?: number; last?: string };
      result: string[][] | null;
    };
    searchPosts: {
      params: HivemindRestPostPage & { q: string; sort?: string; author?: string };
      result: Entry[];
    };
  };
  'hafah-api': {
    'operation-types': {
      params: undefined;
      result: HiveOpTypeSchema[];
    };
  };
  'balance-api': {
    accountDelegations: {
      params: { 'account-name': string };
      result: BalanceApiAccountDelegations;
    };
    proposalsPayments: {
      /** Comma-separated proposal ids, at most 1000 */
      params: { 'proposal-ids': string };
      /** One entry per distinct requested id, in ascending id order */
      result: BalanceApiProposalPaymentTotals[];
    };
  };
  'hafbe-api': {
    witnessVoters: {
      params: {
        'account-name': string;
        /** From 1 */
        page?: number;
        'page-size'?: number;
        sort?: 'vests' | 'account_vests' | 'proxied_vests' | 'timestamp' | 'voter';
        direction?: 'asc' | 'desc';
        /** Lists only the voter of this exact name */
        'voter-name'?: string;
      };
      result: HafbeWitnessVoters;
    };
  };
};
