/**
 * Which accounts this app's safe-storage keys may be unlocked for, told to a page that started no
 * worker, and so must not load hb-auth or wax to ask one (DR-005). A worker runs while a page holds
 * it (worker-release.ts), and starts with every key locked: when no page holds one, as after a reload
 * of the app's only page, every key is locked. A page whose worker answers its lock probe records
 * the accounts that worker holds unlocked, under the worker's URL, for the pages that cannot ask it.
 */
import env from '@beam-australia/react-env';
import { getStorageItem, setStorageItem, StorageTTL } from '@hive/ui/lib/storage-with-ttl';
import { runningWorkers } from './worker-release';

/** The apps' entry for hb-auth's worker, which ends once released (worker-release.ts) */
export const WORKER_PATH = '/auth/releasable-worker.js';

const UNLOCKED_USERS_KEY_PREFIX = 'hbauth-unlocked-users:';

const absoluteUrl = (workerUrl: string): string => new URL(workerUrl, window.location.href).href;

const unlockedUsersKey = (workerUrl: string): string => `${UNLOCKED_USERS_KEY_PREFIX}${absoluteUrl(workerUrl)}`;

const isUserList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((username) => typeof username === 'string');

/** Records `usernames` as the accounts the worker at `workerUrl` holds unlocked, as it just answered. */
export function recordWorkerUnlockedUsers(workerUrl: string, usernames: readonly string[]): void {
  setStorageItem(unlockedUsersKey(workerUrl), usernames, StorageTTL.SESSION);
}

/**
 * The accounts some running worker of this app was last recorded holding unlocked: none when no
 * page holds a worker. Undefined when that cannot be told: a running worker has no record, or the
 * browser cannot tell which workers run.
 */
export async function getRunningWorkersUnlockedUsers(): Promise<ReadonlySet<string> | undefined> {
  const workers = await runningWorkers(`${env('BASE_PATH') || ''}${WORKER_PATH}`);
  if (!workers) return undefined;
  const unlocked = new Set<string>();
  for (const workerUrl of workers) {
    const recorded = getStorageItem<unknown>(unlockedUsersKey(workerUrl));
    if (!isUserList(recorded)) return undefined;
    recorded.forEach((username) => unlocked.add(username));
  }
  return unlocked;
}
