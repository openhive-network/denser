import { observerListsApi } from '@transaction/lib/bridge-api';
import { getReadChain } from '@transaction/lib/chain';
import { fetchHasOwnLists, OWN_LISTS_TTL_MS } from '@transaction/lib/observer-lists';
import { StaleWhileRevalidateCache } from '@transaction/lib/stale-while-revalidate-cache';
import { getLogger } from '@ui/lib/logging';
import { getServerCacheBudget } from './server-cache-budget';

const logger = getLogger('app');

declare global {
  // One cache per server process: route bundles and dev-mode reloads may each evaluate this module.
  var denserOwnListsCache: StaleWhileRevalidateCache<boolean> | undefined;
}

// Answers are kept as long as the browser keeps its own (`OWN_LISTS_TTL_MS`), and none past that.
const getOwnListsCache = (): StaleWhileRevalidateCache<boolean> =>
  (globalThis.denserOwnListsCache ??= new StaleWhileRevalidateCache<boolean>({
    freshMs: OWN_LISTS_TTL_MS,
    staleMs: 0,
    budget: getServerCacheBudget(),
    sizeOf: (value) => String(value).length
  }));

/**
 * Whether `username` has lists of its own, as the server's API nodes answer, kept per account in a
 * process cache. Null when the read failed: it is unknown, and asked again on the next request.
 */
export async function readServerHasOwnLists(username: string): Promise<boolean | null> {
  const chain = getReadChain();
  const key = JSON.stringify([chain.chainId, chain.endpointUrl, 'own-lists', username]);
  try {
    return await getOwnListsCache().get(key, () => fetchHasOwnLists(username, observerListsApi));
  } catch (error) {
    logger.warn(error, 'Reading the own lists of %s failed, rendering with it as the observer', username);
    return null;
  }
}
