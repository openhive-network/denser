import { Page } from '@playwright/test';
import { callHiveApi, callHiveApiForReply } from '../../../../../playwright/support/json-rpc';
import { timed } from '../../../../../playwright/support/timeouts';

export class ApiHelper {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  // Get account info as json from API response
  async getAccountInfoAPI(username: string) {
    const json = await callHiveApi(this.page.request, 'database_api.find_accounts', {
      accounts: [username],
      delayed_votes_active: false
    });
    // Transform response to match the old format for backward compatibility in tests
    return { result: json.result?.accounts };
  }

  // Get Follow count info as json from API response using bridge.get_profile
  async getFollowCountAPI(username: string) {
    const json = await callHiveApi(this.page.request, 'bridge.get_profile', { account: `${username}` });
    // Transform response to match the old format for backward compatibility in tests
    return {
      result: {
        follower_count: json.result?.stats?.followers ?? 0,
        following_count: json.result?.stats?.following ?? 0,
        account: username
      }
    };
  }

  // Get ranked post (default: sort'tranding', limit=20)
  async getRankedPostsAPI(
    sort: string = 'trending',
    start_author: string = '',
    start_permlink: string = '',
    limit: number = 20,
    tag: string = '',
    observer: string = ''
  ) {
    return callHiveApi(this.page.request, 'bridge.get_ranked_posts', {
      sort: `${sort}`,
      start_author: `${start_author}`,
      start_permlink: `${start_permlink}`,
      limit: limit,
      tag: `${tag}`,
      observer: `${observer}`
    });
  }

  // Get List Communities as json from API
  async getListCommunitiesAPI(
    last: string = '',
    limit: number = 100,
    query: string | null = null,
    sort: string = 'rank',
    observer: string = ''
  ) {
    return callHiveApi(this.page.request, 'bridge.list_communities', {
      last: `${last}`,
      limit: limit,
      query: query,
      sort: `${sort}`,
      observer: `${observer}`
    });
  }

  // Get list of witnesses by vote as json from API
  async getListWitnessesByVoteAPI(limit: number = 100) {
    // Use max int64 value as starting point since API iterates downward
    return callHiveApi(this.page.request, 'database_api.list_witnesses', {
      start: ["9223372036854775807", ''],
      limit: limit,
      order: 'by_vote_name'
    });
  }

  // Get dynamic global properties as json from API
  async getDynamicGlobalPropertiesAPI() {
    return callHiveApi(this.page.request, 'database_api.get_dynamic_global_properties', {});
  }

  // Get discussion - post comments (Default - author: "gtg", permlink: "hive-hardfork-25-jump-starter-kit")
  async getDiscussionCommentsAPI(
    author: string = 'gtg',
    permlink: string = 'hive-hardfork-25-jump-starter-kit'
  ) {
    return callHiveApi(this.page.request, 'bridge.get_discussion', {
      author: `${author}`,
      permlink: `${permlink}`
    });
  }

  // Get a single post as json from API response
  async getPostAPI(author: string, permlink: string, observer: string = '') {
    return callHiveApiForReply(this.page.request, 'bridge.get_post', { author, permlink, observer });
  }

  // Get community subscribers as json from API response
  async getCommunitySubscribersAPI(account: string, limit: number = 50, lastId: number = 0) {
    return callHiveApi(this.page.request, 'bridge.account_notifications', {
      account: account,
      limit: limit,
      last_id: lastId
    });
  }

  // Get account notifications as json from API response
  async getAccountNotificationsAPI(account: string, limit: number = 50, lastId: number = 0) {
    return callHiveApi(this.page.request, 'bridge.account_notifications', {
      account: account,
      limit: limit,
      last_id: lastId
    });
  }

  // Get subscribed communitiest by user as json from API response
  async getSubscribedCommunitiesAPI(account: string) {
    return callHiveApi(this.page.request, 'bridge.list_all_subscriptions', { account: account });
  }

  waitForRequestToIntercept(requestUrl: string, requestMethod: string, jsonRpcMethod: string) {
    const broadcastTransaction = timed('broadcast-request', 120000, (timeout) =>
      this.page.waitForRequest(
        (request) => {
          return (
            request.url() === requestUrl &&
            request.method() === requestMethod &&
            request.postDataJSON().method === jsonRpcMethod
          );
        },
        { timeout }
      )
    );
    return broadcastTransaction;
  }
}
