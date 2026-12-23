import {
  OnlineClient,
  type ClientOptions,
  OfflineClient,
  DEFAULT_INIT_TIMEOUT,
  type AuthStatus,
  type KeyAuthorityType,
  type RegisterOptions
} from '@hiveio/hb-auth';

import { getLogger } from '@hive/ui/lib/logging';
import { getSessionTime } from '@hive/ui/lib/session-time-choice';
import env from '@beam-australia/react-env';
import { getChain } from '../wax';
import { getWorkerGeneration, renewSafeStorageGeneration, whenSafeStorageSettles } from './safe-storage-generation';
import { holdRunningWorker, holdWorker, otherRunningWorkers, startWithWorker } from './worker-release';
import { runOperation, type OnlineClientOperationOptions, type OperationClient } from './online-client-operation';
import { getSignOutEpoch, recordWorkerLoggedOut, signOutEpochToLogOut } from './sign-out-epoch';
import { askSafeStorageLock, setSafeStorageLockProbe } from './safe-storage-lock';
import { WORKER_PATH, recordWorkerUnlockedUsers } from './safe-storage-running-lock';
import { LiteWalletClient } from './lite-wallet-client';

export { SupersededKeyWriteError, type OnlineClientOperationOptions } from './online-client-operation';

/**
 * A client of safe storage's worker failed to initialize: the worker did not load, or did not answer
 * hb-auth's handshake in time. Its `cause` is hb-auth's error, whose timeout message blames the WASM,
 * which the handshake does not load.
 */
export class SafeStorageStartError extends Error {
  constructor(options?: ErrorOptions) {
    super('Safe storage could not start; reload the page', options);
    this.name = 'SafeStorageStartError';
  }
}
export type { LiteWalletClient } from './lite-wallet-client';

const logger = getLogger('app');

const getBasePath = (): string => env('BASE_PATH') || '';

// Get the worker URL with proper basePath handling, naming the safe storage generation the worker
// reads (safe-storage-generation.ts) and the idle time, in seconds, it locks after: hb-auth's worker
// keeps the session timeout of the first client starting it, so each timeout has a worker of its own
const getWorkerUrl = (generation: string | null, sessionTime: number, basePath = getBasePath()): string => {
  // Only run in browser context
  if (typeof window === 'undefined') {
    return WORKER_PATH;
  }

  const query = `?${new URLSearchParams({ ...(generation ? { storage: generation } : {}), idle: String(sessionTime) })}`;

  // For subdirectory deployments, construct the full URL to avoid path issues
  if (basePath) {
    // Use the current origin to construct an absolute URL
    const origin = window.location.origin;
    const workerUrl = `${origin}${basePath}${WORKER_PATH}${query}`;
    logger.debug('Worker URL (absolute) computed as: %s (basePath: %s)', workerUrl, basePath);

    return workerUrl;
  }

  // For root deployments, use relative path
  const workerUrl = `${WORKER_PATH}${query}`;
  logger.debug('Worker URL (relative) computed as: %s', workerUrl);

  return workerUrl;
};

const getDefaultClientOptions = (
  generation: string | null,
  basePath = getBasePath(),
  sessionTime = getSessionTime()
): ClientOptions => {
  return {
    sessionTimeout: sessionTime,
    workerUrl: getWorkerUrl(generation, sessionTime, basePath),
    initTimeout: DEFAULT_INIT_TIMEOUT
  };
};

let onlineClientPromise: Promise<GenerationRenewingOnlineClient> | undefined = undefined;
// The safe storage generation the cached online client's worker URL names
let onlineClientGeneration: string | null = null;
// The idle time, in seconds, the cached online client's worker locks after
let onlineClientSessionTime = 0;
// This should be just a reference retrieved from the onlineClientPromise.
let onlineClient: OnlineClient | undefined = undefined;

// The client replacing the online client, started once safe storage settles
let replacementPromise: Promise<GenerationRenewingOnlineClient> | undefined = undefined;
// Resolves once the worker the last replacement retired was let go of, or found held by an operation
let lastRetirement: Promise<void> = Promise.resolve();
// Whether an operation waits for the pending replacement, which then does not wait for other apps' operations
let operationAwaitsReplacement = false;

let offlineClientPromise: Promise<OfflineClient> | undefined = undefined;
let liteWalletClientPromise: Promise<LiteWalletClient> | undefined = undefined;

// Lets go of the worker each online client holds (worker-release.ts)
const workerReleases = new WeakMap<OnlineClient, () => void>();

/** The safe storage generation the clients of the app at `basePath` name in their worker URL */
const currentWorkerGeneration = (basePath = getBasePath()): string | null => getWorkerGeneration(basePath);

/**
 * Its worker holds the wallet files it writes, so right after each write the client renews the safe
 * storage generation as this app's worker's: the app's pages keep sharing that worker, and whatever it
 * has unlocked, while other apps' clients are replaced once safe storage settles. Each write runs as an
 * operation of its own (OnlineClientOperation), which repeats it in the app's current client when
 * another write superseded this client's worker.
 */
class GenerationRenewingOnlineClient extends OnlineClient implements OperationClient {
  readonly #generation: string | null;
  readonly #basePath: string;
  readonly #workerUrl: string;
  #operations = 0;
  #onIdle: (() => void)[] = [];

  constructor(clientOptions: ClientOptions, generation: string | null, basePath: string) {
    super(clientOptions);
    this.#generation = generation;
    this.#basePath = basePath;
    this.#workerUrl = clientOptions.workerUrl;
  }

  /** The URL of the worker the client connects to */
  get workerUrl(): string {
    return this.#workerUrl;
  }

  /** The base path of the app the client is of */
  get basePath(): string {
    return this.#basePath;
  }

  /** Whether its worker is the app's current one */
  get isCurrent(): boolean {
    return this.#generation === currentWorkerGeneration(this.#basePath);
  }

  beginOperation(): void {
    this.#operations += 1;
  }

  endOperation(): void {
    if (--this.#operations > 0) return;
    this.#onIdle.splice(0).forEach((resolve) => resolve());
  }

  /** Whether no operation runs with the client */
  get isIdle(): boolean {
    return !this.#operations;
  }

  /** Resolves once no operation runs with the client */
  whenIdle(): Promise<void> {
    if (!this.#operations) return Promise.resolve();
    return new Promise((resolve) => this.#onIdle.push(resolve));
  }

  override register(
    username: string,
    password: string,
    wifKey: string,
    keyType: KeyAuthorityType,
    strict?: boolean,
    options?: RegisterOptions
  ): Promise<AuthStatus> {
    this.beginOperation();
    return runOperation(this, getClientForOperation, (client) =>
      client.register(username, password, wifKey, keyType, strict, options)
    );
  }

  override importKey(username: string, wifKey: string, keyType: KeyAuthorityType): Promise<string> {
    this.beginOperation();
    return runOperation(this, getClientForOperation, (client) => client.importKey(username, wifKey, keyType));
  }

  override invalidateExistingKey(username: string, keyType: KeyAuthorityType): Promise<void> {
    this.beginOperation();
    return runOperation(this, getClientForOperation, (client) => client.invalidateExistingKey(username, keyType));
  }

  /**
   * Records the wallet files this client's worker wrote as the app's current generation. False when
   * another write renewed the generation while this one ran: the write is to be repeated through the
   * app's current client, as this client's worker holds files older than that write.
   */
  renewGeneration(): boolean {
    // Null also where localStorage cannot keep a generation, which leaves the client current
    if (renewSafeStorageGeneration(this.#basePath, this.#generation) !== null || this.isCurrent) return true;
    logger.warn('Safe storage changed during a write through this HB-Auth worker; repeating it through the current one');
    return false;
  }
}

/**
 * Logs everyone out of the worker at `workerUrl`, which `client` connected to, when it was not logged
 * out of since the last sign-out: it may have outlived every page of its app, which would have heard
 * of the sign-out (sign-out-epoch.ts).
 */
const logoutIfSignedOutSince = async (client: OnlineClient | OfflineClient, workerUrl: string): Promise<void> => {
  const epoch = signOutEpochToLogOut(workerUrl);
  if (epoch === null) return;
  logger.info('Logging everyone out of an HB-Auth worker that was running when they signed out');
  await client.logoutAll();
  recordWorkerLoggedOut(workerUrl, epoch);
};

/**
 * Initializes `client`, and starts its worker's session with a single call, after the clients other
 * pages are starting with that worker: hb-auth's worker starts beekeeper, and instantiates its WASM,
 * for every call that reaches it before the first start finished, and keeps only the last one. A
 * worker that missed a sign-out is logged out of before the client is used. Rejects with
 * SafeStorageStartError when the client does not initialize.
 */
const startClient = (
  client: OnlineClient | OfflineClient,
  chain: Awaited<ReturnType<typeof getChain>>,
  workerUrl: string
): Promise<void> =>
  startWithWorker(workerUrl, async () => {
    await client.initialize(chain).catch((error: unknown) => {
      logger.error(error, 'HB-Auth client did not initialize with its worker %s', workerUrl);
      throw new SafeStorageStartError({ cause: error });
    });
    await client.getRegisteredUsers();
    await logoutIfSignedOutSince(client, workerUrl);
  });

// This is intentionally non-async method as we don't want any race condition for onlineClientPromise !== undefined check
const setOnlineClient = async (
  generation: string | null,
  basePath: string,
  sessionTime: number
): Promise<GenerationRenewingOnlineClient> => {
  const clientOptions = getDefaultClientOptions(generation, basePath, sessionTime);
  logger.info('Creating instance of HB-Auth OnlineClient with options: %o', clientOptions);

  const chain = await getChain();
  // The app's current worker is retired only after its pages moved to another one
  const releaseWorker = (await holdWorker(clientOptions.workerUrl)) ?? (() => {});

  const client = new GenerationRenewingOnlineClient(clientOptions, generation, basePath);

  try {
    await startClient(client, chain, clientOptions.workerUrl);
  } catch (error) {
    releaseWorker();
    throw error;
  }
  workerReleases.set(client, releaseWorker);

  return client;
};

// This is intentionally non-async method as we don't want any race condition for offlineClientPromise !== undefined check
const setOfflineClient = async <T extends OfflineClient>(Client: new (options: ClientOptions) => T): Promise<T> => {
  const clientOptions = getDefaultClientOptions(currentWorkerGeneration());
  logger.info('Creating instance of HB-Auth %s with options: %o', Client.name, clientOptions);

  const chain = await getChain();
  // Held while the page lives: the offline client is never replaced
  await holdWorker(clientOptions.workerUrl);

  const client = new Client(clientOptions);

  await startClient(client, chain, clientOptions.workerUrl);

  return client;
};

/** Locks the worker of a replaced client, which no page of this app is to sign with any more. */
const lockReplacedWorker = async (client: GenerationRenewingOnlineClient): Promise<void> => {
  try {
    await client.lock();
    recordWorkerUnlockedUsers(client.workerUrl, []);
  } catch (error: unknown) {
    // hb-auth rejects locking a worker that has no unlocked session
    logger.info('Did not lock the replaced HB-Auth worker: %s', error instanceof Error ? error.message : String(error));
  }
};

/**
 * Locks the worker of a replaced client once the operations running with it settle, and lets go of
 * it, so it ends, with its WASM, once no page uses it. Resolves once it let go of it, or, when an
 * operation runs with the client, right away: that operation may wait on the user, and the next
 * replacement is not to wait for it.
 */
const retireReplacedClient = (clientPromise: Promise<GenerationRenewingOnlineClient>): Promise<void> =>
  clientPromise
    .then((client) => {
      const released = client.whenIdle().then(async () => {
        await lockReplacedWorker(client);
        workerReleases.get(client)?.();
      });
      return client.isIdle ? released : undefined;
    })
    .catch((error: unknown) => {
      // The client failed to initialize, and let go of its worker then
      logger.info('Replaced an HB-Auth client that did not start: %s', error instanceof Error ? error.message : String(error));
    });

/**
 * The online client, replaced by one with another worker when another app changed safe storage's
 * wallet files since it was created, or the user chose another idle lock: the new worker reads the
 * files, locks after the idle time now chosen, and starts with every key locked. The replaced worker
 * is locked, so no page of this app keeps signing with it, and released.
 */
export const getOnlineClient = (): Promise<OnlineClient> => getRenewingOnlineClient();

/** Whether the cached online client's worker is the one for `generation` and the idle lock now chosen */
const isOnlineClientFor = (generation: string | null): boolean =>
  generation === onlineClientGeneration && getSessionTime() === onlineClientSessionTime;

const startOnlineClient = (generation: string | null, basePath: string): Promise<GenerationRenewingOnlineClient> => {
  const sessionTime = getSessionTime();
  onlineClientGeneration = generation;
  onlineClientSessionTime = sessionTime;
  const clientPromise = setOnlineClient(generation, basePath, sessionTime).catch((error) => {
    // Clear cache so next call retries, unless a newer client replaced it already
    if (onlineClientPromise === clientPromise) onlineClientPromise = undefined;
    throw error;
  });
  onlineClientPromise = clientPromise;
  // The lock state shows once the worker answers, not only at the next poll; a failed start is the caller's
  clientPromise.then(askSafeStorageLock, () => undefined);
  return clientPromise;
};

/**
 * Replaces `replaced` with a client for the generation safe storage settles at, and the idle lock
 * the user chose by then, so the writes of
 * another app's operation start a single worker here. That worker starts only once `replaced`
 * started, and the worker the previous replacement retired was let go of, so the page runs two
 * workers at most, besides those operations still run with: a replacement never waits for an
 * operation, which may wait on the user.
 */
const replaceOnlineClient = async (
  replaced: Promise<GenerationRenewingOnlineClient>,
  basePath: string
): Promise<GenerationRenewingOnlineClient> => {
  await whenSafeStorageSettles(basePath, () => operationAwaitsReplacement);
  await replaced.catch(() => undefined);
  await lastRetirement;
  const generation = currentWorkerGeneration(basePath);
  if (onlineClientPromise && isOnlineClientFor(generation)) return onlineClientPromise;
  logger.info('Safe storage changed in another app, or its idle lock was chosen; starting a new HB-Auth worker');
  lastRetirement = retireReplacedClient(replaced);
  return startOnlineClient(generation, basePath);
};

/**
 * The current client an operation runs, or continues, with: a replacement it waits for waits for
 * safe storage's generation to stay unchanged, not for other apps' operations to end, as one of them
 * may wait for this one.
 */
const getClientForOperation = (basePath = getBasePath()): Promise<GenerationRenewingOnlineClient> => {
  const client = getRenewingOnlineClient(basePath);
  if (replacementPromise) operationAwaitsReplacement = true;
  return client;
};

const getRenewingOnlineClient = (basePath = getBasePath()): Promise<GenerationRenewingOnlineClient> => {
  if (replacementPromise) return replacementPromise;
  const generation = currentWorkerGeneration(basePath);
  if (!onlineClientPromise) return startOnlineClient(generation, basePath);
  if (isOnlineClientFor(generation)) return onlineClientPromise;

  const replacement = replaceOnlineClient(onlineClientPromise, basePath).finally(() => {
    if (replacementPromise !== replacement) return;
    replacementPromise = undefined;
    operationAwaitsReplacement = false;
  });
  replacementPromise = replacement;
  return replacement;
};

/**
 * Runs `operation` with the online client, which keeps its worker unlocked until `operation` settles
 * even when another app's write replaces it meanwhile; once a write of `operation` finds it replaced,
 * `operation` continues with the current one, as it does when another app's write supersedes the
 * client during a write of `operation`, which is repeated there. A key write that continues in
 * another worker unlocks it with the password `operation` unlocked with, or, when it did not, with
 * the one `options.requestPassword` asks for. Every write of `operation` renews the safe storage
 * generation. Resolves and rejects as `operation` does; a key write superseded too many times, or
 * failing to be repeated, rejects with SupersededKeyWriteError.
 */
export const withOnlineClient = async <T>(
  operation: (client: OnlineClient) => Promise<T>,
  options: OnlineClientOperationOptions = {}
): Promise<T> => {
  // Begun as the client resolves, before a replacement can retire it
  const client = await getClientForOperation().then((resolved) => {
    resolved.beginOperation();
    return resolved;
  });
  return runOperation(client, getClientForOperation, operation, options);
};

type WorkerLogout = (client: OnlineClient, workerUrl: string) => Promise<void>;

/** Runs `logout` in the running worker at `workerUrl`, of a client this app no longer creates */
const logoutFromReplacedWorker = async (workerUrl: string, logout: WorkerLogout): Promise<void> => {
  const releaseWorker = await holdRunningWorker(workerUrl);
  // No page holds it, so it does not run, or a page is retiring it, locking it first
  if (!releaseWorker) return;
  try {
    const chain = await getChain();
    const client = new OnlineClient({ ...getDefaultClientOptions(null), workerUrl });
    await startWithWorker(workerUrl, async () => {
      await client.initialize(chain);
      await logout(client, workerUrl);
    });
  } catch (error: unknown) {
    logger.info('Did not log out of a replaced HB-Auth worker: %s', error instanceof Error ? error.message : String(error));
  } finally {
    releaseWorker();
  }
};

/**
 * How long a logout waits for the other running workers, at most: a worker that never answers keeps
 * no logout pending, as the online client's worker was logged out of before
 */
const REPLACED_WORKERS_LOGOUT_TIMEOUT_MS = 10_000;

/**
 * Runs `logout` in every running worker of this app other than the one at `ownWorkerUrl`, resolving
 * once each has settled or REPLACED_WORKERS_LOGOUT_TIMEOUT_MS passed. Never rejects.
 */
const logoutOfReplacedWorkers = async (ownWorkerUrl: string, logout: WorkerLogout): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => resolve('expired'), REPLACED_WORKERS_LOGOUT_TIMEOUT_MS);
  });
  const settled = otherRunningWorkers(ownWorkerUrl)
    .then((replaced) => Promise.allSettled(replaced.map((workerUrl) => logoutFromReplacedWorker(workerUrl, logout))))
    .then(() => 'settled' as const);
  try {
    if ((await Promise.race([settled, expired])) === 'expired')
      logger.info('Stopped waiting for the logout of replaced HB-Auth workers after %d ms', REPLACED_WORKERS_LOGOUT_TIMEOUT_MS);
  } catch (error: unknown) {
    logger.info('Did not list the running HB-Auth workers to log out of: %s', error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Runs `logout` in the online client's worker, then in every other running worker of this app. The
 * client is awaited first, so the worker a pending replacement replaces is among the others, logged
 * out of now rather than only locked once retired. The others are logged out of even when the
 * client, or its logout, fails; their failures are not reported. Rejects as the online client, or
 * its logout, does.
 */
const logoutOfRunningWorkers = async (logout: WorkerLogout): Promise<void> => {
  const clientPromise = getRenewingOnlineClient();
  const client = await clientPromise.catch(() => undefined);
  const currentLogout = clientPromise.then((current) => logout(current, current.workerUrl));
  await currentLogout.catch(() => undefined);
  await logoutOfReplacedWorkers(client?.workerUrl ?? getWorkerUrl(onlineClientGeneration, onlineClientSessionTime), logout);
  await currentLogout;
};

/**
 * Logs `username` out of the online client's worker, and out of every other running worker of this
 * app: a page that has not asked for a client since keeps signing with its own. A worker no page
 * holds is not running, and is not started to be logged out of. Rejects as the online client's
 * logout does.
 */
export const logoutFromEveryWorker = (username: string): Promise<void> =>
  logoutOfRunningWorkers((client) => client.logout(username));

/**
 * Logs `username` out as `logoutFromEveryWorker` does when this page has asked for the online
 * client; otherwise starts no client and resolves. A running worker is held by a page that asked for
 * one, so of the pages that hear of a logout, those that did lock every running worker.
 */
export const logoutFromStartedWorkers = async (username: string): Promise<void> => {
  if (!onlineClientPromise) return;
  await logoutFromEveryWorker(username);
};

/**
 * Ends the session of, and locks, every user unlocked in any running worker of this app, whether or
 * not this page knows of it, when this page has asked for the online client; otherwise starts no
 * client and resolves, as `logoutFromStartedWorkers` does. Records the workers it logged out of in
 * the current sign-out epoch, so pages connecting to them do not log out whoever signs in next.
 * Rejects as the online client's logout does.
 */
export const logoutEveryoneFromStartedWorkers = async (): Promise<void> => {
  if (!onlineClientPromise) return;
  const epoch = getSignOutEpoch();
  await logoutOfRunningWorkers(async (client, workerUrl) => {
    await client.logoutAll();
    if (epoch !== null) recordWorkerLoggedOut(workerUrl, epoch);
  });
};

export const getOfflineClient = (): Promise<OfflineClient> => {
  if (offlineClientPromise)
    return offlineClientPromise;

  offlineClientPromise = setOfflineClient(OfflineClient).catch((error) => {
    offlineClientPromise = undefined; // Clear cache so next call retries
    throw error;
  });
  return offlineClientPromise;
};

/**
 * The offline client of the lite accounts' safe storage entries (lite-wallet-client.ts), with the
 * worker the offline client has, started on the first call.
 */
export const getLiteWalletClient = (): Promise<LiteWalletClient> => {
  if (liteWalletClientPromise) return liteWalletClientPromise;

  liteWalletClientPromise = setOfflineClient(LiteWalletClient).catch((error) => {
    liteWalletClientPromise = undefined; // Clear cache so next call retries
    throw error;
  });
  return liteWalletClientPromise;
};

// Asks the online client this page started, and starts none: a page that has not signed holds no worker
setSafeStorageLockProbe(async () => {
  if (!onlineClientPromise) return undefined;
  const client = await onlineClientPromise;
  const users = await client.getRegisteredUsers();
  const unlocked = users.filter((user) => user.unlocked).map((user) => user.username);
  // For the pages that started no worker to ask (safe-storage-running-lock.ts)
  recordWorkerUnlockedUsers(client.workerUrl, unlocked);
  return unlocked;
});
