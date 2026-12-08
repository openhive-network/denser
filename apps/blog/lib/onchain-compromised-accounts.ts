import { getFollowList } from '@transaction/lib/bridge-api';
import { renderDeadline } from '@transaction/lib/render-deadline';
import { setOnChainCompromisedAccounts } from '@ui/config/lists/compromised-accounts';
import { getLogger } from '@ui/lib/logging';

// The on-chain list of compromised and scam accounts is the blacklist of @hive.blog. Server side only:
// the copy is kept for ten minutes, the last good copy stays when the API fails or answers something
// that is not a list (retried after a minute), and the first request after a start waits at most two
// seconds for it.
const LIST_ACCOUNT = 'hive.blog';
const CACHE_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const FIRST_WAIT_MS = 2000;
const ACCOUNT_NAME = /^[a-z][a-z0-9.-]{2,15}$/;

const logger = getLogger('app');

interface IOnChainListState {
  names: string[];
  loaded: boolean;
  validUntil: number;
  pending: Promise<string[]> | null;
}

declare global {
  // One copy per server process: route bundles and dev-mode reloads may each evaluate this module.
  var denserOnChainCompromisedAccountsState: IOnChainListState | undefined;
}

const getState = (): IOnChainListState =>
  (globalThis.denserOnChainCompromisedAccountsState ??= {
    names: [],
    loaded: false,
    validUntil: 0,
    pending: null
  });

class InvalidFollowListError extends Error {
  constructor() {
    super(`bridge.get_follow_list of ${LIST_ACCOUNT} did not answer a list`);
    this.name = 'InvalidFollowListError';
  }
}

const namesOf = (list: unknown): string[] => {
  if (!Array.isArray(list)) throw new InvalidFollowListError();
  return list.flatMap((entry: unknown) => {
    const name: unknown = typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'name') : undefined;
    if (typeof name !== 'string') return [];
    const lower = name.toLowerCase();
    return ACCOUNT_NAME.test(lower) ? [lower] : [];
  });
};

const refresh = (state: IOnChainListState): Promise<string[]> => {
  // Shared by every request waiting for it, so no single request's read deadline may cut it short.
  state.pending ??= renderDeadline
    .runOutside(() => getFollowList(LIST_ACCOUNT, 'blacklisted'))
    .then((list) => {
      state.names = namesOf(list);
      state.loaded = true;
      state.validUntil = Date.now() + CACHE_MS;
      setOnChainCompromisedAccounts(state.names);
      return state.names;
    })
    .catch((error: unknown) => {
      logger.warn(error, 'Reading the blacklist of @%s failed, keeping the last good copy', LIST_ACCOUNT);
      state.validUntil = Date.now() + RETRY_MS;
      return state.names;
    })
    .finally(() => {
      state.pending = null;
    });
  return state.pending;
};

/** The names on @hive.blog's blacklist, for the root layout to hand to the page. Never rejects. */
export const getOnChainCompromisedAccounts = async (): Promise<string[]> => {
  const state = getState();
  if (Date.now() < state.validUntil) return state.names;
  const request = refresh(state);
  if (state.loaded) return state.names;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const firstWait = new Promise<string[]>((resolve) => {
    timer = setTimeout(() => resolve(state.names), FIRST_WAIT_MS);
  });
  return Promise.race([request, firstWait]).finally(() => clearTimeout(timer));
};
