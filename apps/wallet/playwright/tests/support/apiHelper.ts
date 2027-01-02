import { Page } from "@playwright/test";
import { callHiveApi } from "../../../../../playwright/support/json-rpc";

// Market API Response Types
export interface MarketTickerResult {
  latest: string;
  lowest_ask: string;
  highest_bid: string;
  percent_change: string;
  hive_volume: { amount: string; precision: number; nai: string };
  hbd_volume: { amount: string; precision: number; nai: string };
}

export interface MarketTickerResponse {
  id: number;
  jsonrpc: string;
  result: MarketTickerResult;
}

export interface OrderBookOrder {
  order_price: {
    base: { amount: string; precision: number; nai: string };
    quote: { amount: string; precision: number; nai: string };
  };
  real_price: string;
  hive: number;
  hbd: number;
  created: string;
}

export interface OrderBookResult {
  bids: OrderBookOrder[];
  asks: OrderBookOrder[];
}

export interface OrderBookResponse {
  id: number;
  jsonrpc: string;
  result: OrderBookResult;
}

export interface RecentTrade {
  date: string;
  current_pays: { amount: string; precision: number; nai: string };
  open_pays: { amount: string; precision: number; nai: string };
}

export interface RecentTradesResult {
  trades: RecentTrade[];
}

export interface RecentTradesResponse {
  id: number;
  jsonrpc: string;
  result: RecentTradesResult;
}

export class ApiHelper {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  // Get account info as json from API response
  async getAccountInfoAPI(username: string) {
    const json = await callHiveApi(this.page.request, "database_api.find_accounts", {
      accounts: [username],
      delayed_votes_active: false,
    });
    // Transform response to match the old format for backward compatibility in tests
    return { result: json.result?.accounts };
  }

  // Get Follow count info as json from API response using bridge.get_profile
  async getFollowCountAPI(username: string) {
    const json = await callHiveApi(this.page.request, "bridge.get_profile", { account: `${username}` });
    // Transform response to match the old format for backward compatibility in tests
    return {
      result: {
        follower_count: json.result?.stats?.followers ?? 0,
        following_count: json.result?.stats?.following ?? 0,
        account: username,
      },
    };
  }

  // Get ranked post (default: sort'tranding', limit=20)
  async getRankedPostsAPI(
    sort: string = "trending",
    start_author: string = "",
    start_permlink: string = "",
    limit: number = 20,
    tag: string = "",
    observer: string = ""
  ) {
    return callHiveApi(this.page.request, "bridge.get_ranked_posts", {
      sort: `${sort}`,
      start_author: `${start_author}`,
      start_permlink: `${start_permlink}`,
      limit: limit,
      tag: `${tag}`,
      observer: `${observer}`,
    });
  }

  // Get List Communities as json from API
  async getListCommunitiesAPI(
    last: string = "",
    limit: number = 100,
    query: string | null = null,
    sort: string = "rank",
    observer: string = ""
  ) {
    return callHiveApi(this.page.request, "bridge.list_communities", {
      last: `${last}`,
      limit: limit,
      query: query,
      sort: `${sort}`,
      observer: `${observer}`,
    });
  }

  // Get list of witnesses by vote as json from API
  async getListWitnessesByVoteAPI(limit: number = 100) {
    // Use max int64 value as starting point since API iterates downward
    return callHiveApi(this.page.request, "database_api.list_witnesses", {
      start: ["9223372036854775807", ""],
      limit: limit,
      order: "by_vote_name",
    });
  }

  // Get dynamic global properties as json from API
  async getDynamicGlobalPropertiesAPI() {
    return callHiveApi(this.page.request, "database_api.get_dynamic_global_properties", {});
  }

  // Get discussion - post comments (Default - author: "gtg", permlink: "hive-hardfork-25-jump-starter-kit")
  async getDiscussionCommentsAPI(
    author: string = "gtg",
    permlink: string = "hive-hardfork-25-jump-starter-kit"
  ) {
    return callHiveApi(this.page.request, "bridge.get_discussion", {
      author: `${author}`,
      permlink: `${permlink}`,
    });
  }

  // Get community subscribers as json from API response
  async getCommunitySubscribersAPI(
    account: string,
    limit: number = 50,
    lastId: number = 0
  ) {
    return callHiveApi(this.page.request, "bridge.account_notifications", {
      account: account,
      limit: limit,
      last_id: lastId,
    });
  }

  // Get list of proposals as json from API response from database_api.list_proposals
  async getListOfProposalsDatabaseAPI(
    start: [] = [],
    limit: number = 30,
    order: string = "by_total_votes",
    order_direction: string = "descending",
    status: string = "votable",
    last_id?: number
  ) {
    return callHiveApi(this.page.request, "database_api.list_proposals", {
      start: start,
      limit: limit,
      order: order,
      order_direction: order_direction,
      status: status,
      last_id: last_id,
    });
  }

  /**
   * Get market ticker (statistics) from API.
   * Returns latest price, highest bid, lowest ask, percent change, and volumes.
   */
  async getMarketTickerAPI(): Promise<MarketTickerResponse> {
    return callHiveApi(this.page.request, "market_history_api.get_ticker", {});
  }

  /**
   * Get order book (buy and sell orders) from API.
   * @param limit Maximum number of orders to return (default: 500)
   */
  async getOrderBookAPI(limit: number = 500): Promise<OrderBookResponse> {
    return callHiveApi(this.page.request, "market_history_api.get_order_book", { limit });
  }

  /**
   * Get recent trades from API.
   * @param limit Maximum number of trades to return (default: 1000)
   */
  async getRecentTradesAPI(limit: number = 1000): Promise<RecentTradesResponse> {
    return callHiveApi(this.page.request, "market_history_api.get_recent_trades", { limit });
  }
}
