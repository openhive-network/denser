import { getFollowList } from '@transaction/lib/bridge-api';
import { setOnChainCompromisedAccounts } from '@ui/config/lists/compromised-accounts';

// The on-chain list of compromised and scam accounts is the blacklist of @hive.blog. Server side only:
// the copy is kept for ten minutes, the last good copy stays when the API fails (retried after a minute),
// and the first request after a start waits at most two seconds for it.
const LIST_ACCOUNT = 'hive.blog';
const CACHE_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const FIRST_WAIT_MS = 2000;
const ACCOUNT_NAME = /^[a-z][a-z0-9.-]{2,15}$/;

let names: string[] = [];
let loaded = false;
let validUntil = 0;
let pending: Promise<string[]> | null = null;

const refresh = (): Promise<string[]> => {
  if (!pending) {
    pending = getFollowList(LIST_ACCOUNT, 'blacklisted')
      .then((list) => {
        names = list.map((entry) => entry.name.toLowerCase()).filter((name) => ACCOUNT_NAME.test(name));
        loaded = true;
        validUntil = Date.now() + CACHE_MS;
        setOnChainCompromisedAccounts(names);
        return names;
      })
      .catch(() => {
        validUntil = Date.now() + RETRY_MS;
        return names;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
};

/** The names on @hive.blog's blacklist, for the root layout to hand to the page. */
export const getOnChainCompromisedAccounts = async (): Promise<string[]> => {
  if (Date.now() >= validUntil) {
    const request = refresh();
    if (!loaded) {
      return Promise.race([
        request,
        new Promise<string[]>((resolve) => setTimeout(() => resolve(names), FIRST_WAIT_MS))
      ]);
    }
  }
  return names;
};
