import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Server } from 'http';
import { withFixturePostingKey } from '../fixture-auth/fixture-posting-key';

/**
 * A single recorded request/response pair.
 *
 * Handles both JSON-RPC (POST / with {method, params}) and arbitrary HTTP
 * calls (REST, GETs, etc.). Matching during replay is done via `requestHash`,
 * which is derived from (httpMethod + requestPath + requestQuery + requestBody).
 *
 * For JSON-RPC requests we additionally record `method` and `params` for
 * human readability, but they are not used for matching.
 */
export interface IFixtureEntry {
  httpMethod: string;
  requestPath: string;
  requestQuery?: Record<string, unknown>;
  requestBody?: unknown;
  requestHash: string;

  /** JSON-RPC method name, when applicable (e.g. "bridge.list_communities") */
  method?: string;
  /** JSON-RPC params, when applicable */
  params?: Record<string, unknown>;
  /** Legacy hash of (method, params) — kept for backward compatibility with old fixtures */
  paramsHash?: string;

  response: unknown;
  responseStatus?: number;
  responseContentType?: string;
}

export interface IJsonRpcCall {
  method: string;
  params: Record<string, unknown>;
}

/** A request the replay proxy had no recording for. */
export interface IReplayMiss {
  /** JSON-RPC method, or `<HTTP method> <path>` for non-RPC calls */
  method: string;
  /** Normalized request hash (same scheme as `IFixtureEntry.requestHash`) */
  hash: string;
  /** JSON-RPC params, which tell apart two misses of one method; absent for non-RPC calls */
  params?: Record<string, unknown>;
}

export interface IFixtureProxyHandle {
  close: () => Promise<void>;
  /** Returns the misses recorded since the previous call and forgets them. Always empty in record mode. */
  drainMisses: () => IReplayMiss[];
  /**
   * Holds every replayed JSON-RPC response whose call matches `filter` until
   * the returned `release` runs, so a test can observe a pending UI state
   * deterministically. No-op in record mode.
   */
  holdResponses: (filter: (call: IJsonRpcCall) => boolean) => () => void;
  /**
   * Drops the connection of the next `times` replayed JSON-RPC calls whose call
   * matches `filter` (default: every one) without answering — the way an API
   * node blip reaches the app ("fetch failed"). Reaches server-side calls too.
   * Returns `restore`, which stops it. No-op in record mode.
   */
  failRequests: (filter: (call: IJsonRpcCall) => boolean, times?: number) => () => void;
  /**
   * Counts the JSON-RPC calls matching `filter` that reach the proxy from now on, including ones
   * `failRequests` drops. `count()` reads the tally, `stop()` ends it. Always 0 in record mode.
   */
  countRequests: (filter: (call: IJsonRpcCall) => boolean) => { count: () => number; stop: () => void };
  /**
   * Serves FIXTURE_POSTING_PUBLIC_KEY among `account`'s posting keys in every replayed `find_accounts`
   * answer, so the signers' key check takes a signature of FIXTURE_POSTING_WIF as the account's own.
   * Returns `restore`, which stops it. No-op in record mode.
   */
  servePostingKeyOf: (account: string) => () => void;
  port: number;
  url: string;
  fixtureDir: string;
  mode: 'record' | 'replay';
}

const FIXTURES_ROOT = path.resolve(__dirname, '..', '..', 'mock', 'fixtures');

/**
 * Where the fixture dirs live. Default: the blog's `tests/mock/fixtures`. The wallet's recorded
 * specs keep theirs under `apps/wallet/playwright/tests/mock/fixtures` and pass that root.
 */
export interface IFixtureRootOption {
  fixturesRoot?: string;
}

/**
 * Fields that vary per-call and must be stripped before hashing so that
 * record and replay signatures match. Covers:
 *   - `id`: JSON-RPC request counter (increments per call)
 *   - `signatures`: cryptographic sigs, regenerated on each attempt
 *   - `expiration`, `ref_block_num`, `ref_block_prefix`: transaction
 *     TaPoS metadata tied to the current head block
 */
const VOLATILE_FIELDS = new Set([
  'id',
  'signatures',
  'expiration',
  'ref_block_num',
  'ref_block_prefix'
]);

function stripVolatileFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripVolatileFields);
  }
  if (typeof value === 'object' && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!VOLATILE_FIELDS.has(k)) {
        result[k] = stripVolatileFields(v);
      }
    }
    return result;
  }
  return value;
}

/**
 * Normalize a request body for hashing.
 *
 * Strips volatile fields (JSON-RPC `id`, signatures, TaPoS metadata) so
 * that two semantically-identical calls produce the same hash at record
 * and replay time.
 */
function normalizeBodyForHash(body: unknown): unknown {
  return stripVolatileFields(body);
}

/**
 * Compute a stable hash of a full HTTP request signature.
 * Same (method + path + query + body) = same hash.
 */
function computeRequestHash(
  httpMethod: string,
  requestPath: string,
  query: Record<string, unknown>,
  body: unknown
): string {
  const payload = JSON.stringify({
    m: httpMethod.toUpperCase(),
    p: requestPath,
    q: query,
    b: normalizeBodyForHash(body)
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

/**
 * Legacy hash used by older JSON-RPC-only fixtures.
 */
function computeParamsHash(method: string, params: Record<string, unknown>): string {
  const payload = JSON.stringify({ method, params });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

function extractJsonRpc(body: unknown): IJsonRpcCall | null {
  if (typeof body !== 'object' || body === null) return null;
  const obj = body as Record<string, unknown>;
  if (typeof obj.method !== 'string') return null;
  return {
    method: obj.method,
    params: (obj.params as Record<string, unknown>) ?? {}
  };
}

const isLiteApiCall = (call: IJsonRpcCall): boolean => call.method.startsWith('lite.');

/** A vote-free post read (`bridge.get_post_v2`, ...), which hivemind before its vote-free reads lacks. */
const isVoteFreeCall = (call: IJsonRpcCall): boolean => call.method.endsWith('_v2');

/** hivemind's BM25 similar posts, which hivemind before `search-api.find_similar` (hivemind#428) lacks. */
const isFindSimilarCall = (call: IJsonRpcCall): boolean => call.method === 'search-api.find_similar';

/**
 * The root layout's read of @hive.blog's blacklist (`lib/onchain-compromised-accounts.ts`). The server
 * makes it at times no spec chooses (once per process start, then every ten minutes, or every minute
 * after a failure), so a spec's recording cannot be expected to hold it.
 */
const isOnChainCompromisedListCall = (call: IJsonRpcCall): boolean =>
  call.method === 'bridge.get_follow_list' &&
  call.params.observer === 'hive.blog' &&
  call.params.follow_type === 'blacklisted';

/**
 * A lookup of a transaction by the app's server (`GET /api/transaction-status`), made after a broadcast
 * fails: a recording made without it answers as a node that does not know the transaction.
 */
const isFindTransactionCall = (call: IJsonRpcCall): boolean =>
  call.method === 'transaction_status_api.find_transaction';

/**
 * A read of an account's owner history, made after a sign-in key or password is refused: a recording
 * made without it answers as the history of an account whose owner key did not change lately.
 */
const isOwnerHistoryRead = (call: IJsonRpcCall): boolean => call.method === 'database_api.find_owner_histories';

/** The accounts the recorded accounts' authorities grant one of their roles to (`account_auths`). */
function grantedAccountsOf(fixtures: Map<string, IFixtureEntry[]>): Set<string> {
  const granted = new Set<string>();
  for (const entry of [...fixtures.values()].flat()) {
    if (entry.method !== 'database_api.find_accounts') continue;
    const accounts = (entry.response as { result?: { accounts?: unknown } } | null)?.result?.accounts;
    if (!Array.isArray(accounts)) continue;
    for (const account of accounts as Record<string, { account_auths?: [string, number][] } | undefined>[]) {
      for (const role of ['owner', 'active', 'posting']) {
        for (const [name] of account[role]?.account_auths ?? []) granted.add(name);
      }
    }
  }
  return granted;
}

/**
 * The signers' key check reads the accounts a role is granted to, to weigh their keys: a recording made
 * before it answers as a node without those accounts, whose keys then meet no grant.
 */
const isGrantedAccountsRead = (call: IJsonRpcCall, granted: ReadonlySet<string>): boolean => {
  const accounts = call.params.accounts;
  return (
    call.method === 'database_api.find_accounts' &&
    Array.isArray(accounts) &&
    accounts.length > 0 &&
    accounts.every((name) => typeof name === 'string' && granted.has(name))
  );
};

/** What such a hivemind answers a method it lacks, the namespace mangled as it mangles it. */
const unknownMethodError = (method: string) => ({
  code: -32602,
  message: `Assert Exception:unknown method: ${method.replace('bridge.', 'bridge_api')}`
});

function safeFilenamePart(s: string): string {
  const cleaned = s.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return cleaned.slice(0, 80) || 'root';
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Get the fixture directory for a given test name.
 */
export function getFixtureDir(testName: string, fixturesRoot: string = FIXTURES_ROOT): string {
  const safeName = testName.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(fixturesRoot, safeName);
}

/**
 * Check if fixtures already exist for a test.
 */
export function hasFixtures(testName: string, fixturesRoot: string = FIXTURES_ROOT): boolean {
  const dir = getFixtureDir(testName, fixturesRoot);
  return fs.existsSync(path.join(dir, '_index.json'));
}

// ─── RECORD MODE ────────────────────────────────────────────────────────────

/**
 * Creates a recording proxy that forwards all requests (any HTTP method,
 * any path) to the real API and saves each unique request/response pair
 * into a test-specific fixture directory.
 *
 * Duplicate (method + path + body + query) combos are skipped to keep
 * fixture directories small.
 */
export async function createFixtureProxy(
  testName: string,
  options: {
    target?: string;
    port?: number;
  } & IFixtureRootOption = {}
): Promise<IFixtureProxyHandle> {
  const { target = 'api.hive.blog', port = 8200, fixturesRoot = FIXTURES_ROOT } = options;

  const fixtureDir = getFixtureDir(testName, fixturesRoot);

  // Clean previous fixtures for this test
  if (fs.existsSync(fixtureDir)) {
    fs.rmSync(fixtureDir, { recursive: true });
  }
  fs.mkdirSync(fixtureDir, { recursive: true });

  let requestCount = 0;
  let savedCount = 0;
  let inFlightRequests = 0;
  const labelCounts = new Map<string, number>();
  const savedHashes = new Set<string>();

  const app = express();
  app.use(cors());
  // JSON-RPC payloads can be large (e.g. ranked_posts). Allow 10mb.
  app.use(express.json({ limit: '10mb' }));
  // Fallback for non-JSON text payloads (rare, but keeps us robust).
  app.use(express.text({ limit: '10mb', type: ['text/*'] }));

  app.get('/_status', (_req, res) => {
    res.json({
      status: 'fixture-proxy-record',
      testName,
      totalRequests: requestCount,
      savedFixtures: savedCount
    });
  });

  app.use(async (req, res) => {
    inFlightRequests++;
    const startTime = Date.now();
    const httpMethod = req.method;
    const requestPath = req.path;
    const query = req.query as Record<string, unknown>;
    // express.json/text give us {} for empty bodies — normalize to undefined
    // so requestHash is stable for GET requests
    const reqBody =
      httpMethod === 'GET' || httpMethod === 'HEAD'
        ? undefined
        : typeof req.body === 'object' && req.body !== null && Object.keys(req.body).length === 0
          ? undefined
          : req.body;

    const targetHost = (req.headers['x-hive-target'] as string) || target;
    const targetUrl = `https://${targetHost}${req.originalUrl}`;

    const jsonRpc = extractJsonRpc(reqBody);
    const label = jsonRpc?.method || `${httpMethod} ${requestPath}`;

    try {
      const fetchHeaders: Record<string, string> = {};
      const reqContentType = req.headers['content-type'];
      if (reqContentType) fetchHeaders['content-type'] = String(reqContentType);
      else if (reqBody !== undefined) fetchHeaders['content-type'] = 'application/json';

      const fetchOpts: RequestInit = {
        method: httpMethod,
        headers: fetchHeaders
      };
      if (reqBody !== undefined) {
        fetchOpts.body = typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody);
      }

      const upstream = await fetch(targetUrl, fetchOpts);
      const upstreamContentType = upstream.headers.get('content-type') || '';
      const rawText = await upstream.text();
      const responseBody = upstreamContentType.includes('json')
        ? safeJsonParse(rawText)
        : rawText;
      const durationMs = Date.now() - startTime;

      requestCount++;
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);

      const requestHash = computeRequestHash(httpMethod, requestPath, query, reqBody);

      if (!savedHashes.has(requestHash)) {
        savedHashes.add(requestHash);
        savedCount++;

        const paddedIndex = String(savedCount).padStart(4, '0');
        const nameStem = jsonRpc?.method
          ? safeFilenamePart(jsonRpc.method)
          : `${httpMethod}_${safeFilenamePart(requestPath)}`;
        const filename = `${paddedIndex}-${nameStem}.json`;

        const entry: IFixtureEntry = {
          httpMethod,
          requestPath,
          requestQuery: Object.keys(query).length > 0 ? query : undefined,
          requestBody: reqBody,
          requestHash,
          method: jsonRpc?.method,
          params: jsonRpc?.params,
          response: responseBody,
          responseStatus: upstream.status,
          responseContentType: upstreamContentType || undefined
        };

        fs.writeFileSync(path.join(fixtureDir, filename), JSON.stringify(entry, null, 2));

        console.log(
          `[fixture-proxy:record] #${savedCount} ${label} (${durationMs}ms) → ${filename}`
        );
      } else {
        console.log(
          `[fixture-proxy:record] ${label} (${durationMs}ms) — duplicate, skipped`
        );
      }

      // Forward upstream response to the app
      if (upstreamContentType) res.setHeader('content-type', upstreamContentType);
      res.status(upstream.status).send(rawText);
    } catch (err) {
      console.error(
        `[fixture-proxy:record] Error proxying ${httpMethod} ${requestPath}:`,
        err
      );
      res.status(502).json({ error: 'Proxy error', details: String(err) });
    } finally {
      inFlightRequests--;
    }
  });

  let server: Server;
  await new Promise<void>((resolve, reject) => {
    server = app.listen(port, (error?: Error) => {
      if (error) reject(error);
      else resolve();
    });
  });

  console.log(
    `[fixture-proxy:record] Test "${testName}" — recording to ${fixtureDir}, proxying to ${target}`
  );

  return {
    close: async () => {
      // Wait for in-flight requests to complete (max 5s)
      const deadline = Date.now() + 5000;
      while (inFlightRequests > 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }

      // Write index/summary
      const methodStats: Record<string, number> = {};
      for (const [m, c] of labelCounts.entries()) {
        methodStats[m] = c;
      }
      fs.writeFileSync(
        path.join(fixtureDir, '_index.json'),
        JSON.stringify(
          {
            testName,
            recordedAt: new Date().toISOString(),
            totalRequests: requestCount,
            savedFixtures: savedCount,
            duplicatesSkipped: requestCount - savedCount,
            methods: methodStats
          },
          null,
          2
        )
      );
      console.log(
        `[fixture-proxy:record] Done — ${savedCount} unique fixtures saved (${requestCount - savedCount} duplicates skipped) for "${testName}"`
      );

      // server.close() waits for existing connections to drain on its own,
      // but the next worker's createReplayProxy may try to listen on the
      // same port before those connections (idle keep-alives from the
      // page/SSR fetcher) actually finish — manifesting as EADDRINUSE.
      // Drop idle sockets first, then force-close any that linger.
      server.closeIdleConnections?.();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      server.closeAllConnections?.();
    },
    drainMisses: () => [],
    holdResponses: () => () => {},
    failRequests: () => () => {},
    countRequests: () => ({ count: () => 0, stop: () => {} }),
    servePostingKeyOf: () => () => {},
    port,
    url: `http://localhost:${port}`,
    fixtureDir,
    mode: 'record'
  };
}

// ─── REPLAY MODE ────────────────────────────────────────────────────────────

/**
 * Parse one fixture JSON file into a normalized entry + its lookup key.
 * Handles legacy JSON-RPC-only fixtures by migrating them and re-hashing
 * against the canonical (method + path + body + query) scheme.
 */
function parseFixtureFile(filePath: string): { key: string; entry: IFixtureEntry } {
  const content = fs.readFileSync(filePath, 'utf-8');
  const raw = JSON.parse(content) as Partial<IFixtureEntry>;

  let entry: IFixtureEntry;
  if (!raw.requestHash) {
    const method = raw.method ?? '';
    const params = (raw.params as Record<string, unknown>) ?? {};
    const legacyHash = raw.paramsHash ?? computeParamsHash(method, params);
    entry = {
      httpMethod: 'POST',
      requestPath: '/',
      requestBody: { jsonrpc: '2.0', method, params, id: 1 },
      requestHash: legacyHash,
      method,
      params,
      paramsHash: legacyHash,
      response: raw.response,
      responseStatus: 200,
      responseContentType: 'application/json'
    };
  } else {
    entry = raw as IFixtureEntry;
  }

  // Always recompute the hash from the stored request (with normalization),
  // so fixtures recorded before id-stripping was added still match at replay.
  const key = computeRequestHash(
    entry.httpMethod,
    entry.requestPath,
    (entry.requestQuery as Record<string, unknown>) ?? {},
    entry.requestBody
  );
  return { key, entry };
}

/**
 * Append every fixture file in `dir` into the `fixtures` map. For keys
 * that repeat within a directory (e.g. paginated/polling responses),
 * entries are preserved in record order and served via a call counter
 * at replay time.
 */
function loadFixtureDir(
  dir: string,
  fixtures: Map<string, IFixtureEntry[]>,
  onKey?: (key: string, file: string) => void
): void {
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .sort(); // sorted by index prefix

  for (const file of files) {
    const { key, entry } = parseFixtureFile(path.join(dir, file));
    onKey?.(key, file);
    if (!fixtures.has(key)) {
      fixtures.set(key, []);
    }
    fixtures.get(key)!.push(entry);
  }
}

/**
 * Load all fixture entries from a test's fixture directory, grouped by
 * requestHash. If `_index.json` declares a `base`, the base dir is loaded
 * first; then variant files overlay on top — the first variant entry for
 * a given key clears the base's entries for that key, so variant's entries
 * fully replace (rather than append to) the base's.
 *
 * A variant patch whose key isn't present in the base is a "stale overlay":
 * typically caused by re-recording the base without running
 * `generate-voted-variants.mjs`. The patch becomes a no-op (replay serves
 * the un-patched base response). Warn loudly so the drift is visible.
 */
function loadFixtures(fixtureDir: string, fixturesRoot: string = FIXTURES_ROOT): Map<string, IFixtureEntry[]> {
  const fixtures = new Map<string, IFixtureEntry[]>();

  const indexPath = path.join(fixtureDir, '_index.json');
  let baseDir: string | null = null;
  // `additive: true` in _index.json marks a variant whose unique files
  // are intended to ADD new (method, paramsHash) pairs to the chain
  // rather than patch existing ones. Used by shared-base setups where
  // siblings (e.g. socialBlacklistListPage, socialFollowedBlacklistsPage)
  // chain to a common base for read-only RPCs but each carries its own
  // `bridge.get_follow_list` recording with a distinct `follow_type`.
  // Suppresses the STALE OVERLAY warning, which is meant to flag patch
  // drift — irrelevant when the missing key was never expected to exist
  // in the base.
  let additive = false;
  // `addedFiles` names the variant's files that add a call the base never made, the rest patching it
  let addedFiles = new Set<string>();
  if (fs.existsSync(indexPath)) {
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
    if (typeof index.base === 'string' && index.base.length > 0) {
      baseDir = path.join(fixturesRoot, index.base);
    }
    if (index.additive === true) {
      additive = true;
    }
    if (Array.isArray(index.addedFiles)) {
      addedFiles = new Set(index.addedFiles);
    }
  }

  if (baseDir) {
    // Recursive base resolution: the base itself may declare a base
    // (e.g. postPayoutCommunity → postCreateCommunity → postCreate).
    // Walking back via `loadFixtures` instead of `loadFixtureDir` lets
    // a chain of overlays compose correctly — without this, a 2-level
    // overlay loses every fixture from the root.
    for (const [k, v] of loadFixtures(baseDir, fixturesRoot)) {
      fixtures.set(k, v);
    }
    const baseKeys = new Set(fixtures.keys());
    const replacedKeys = new Set<string>();
    loadFixtureDir(fixtureDir, fixtures, (key, file) => {
      if (!replacedKeys.has(key)) {
        replacedKeys.add(key);
        // Variant's entries for this key fully replace the base's.
        fixtures.set(key, []);
      }
      if (!baseKeys.has(key) && !additive && !addedFiles.has(file)) {
        console.warn(
          `[fixture-proxy:replay] STALE OVERLAY — ${file} (hash=${key}) ` +
            `in ${path.basename(fixtureDir)} has no matching entry in base "${path.basename(baseDir!)}". ` +
            `Likely cause: base was re-recorded without regenerating variants. ` +
            `Fix: node apps/blog/playwright/tests/support/fixture-auth/generate-voted-variants.mjs`
        );
      }
    });
  } else {
    loadFixtureDir(fixtureDir, fixtures);
  }

  return fixtures;
}

/**
 * Creates a replay proxy that serves responses from previously recorded
 * fixture files. No real API calls are made.
 *
 * Matching strategy:
 * 1. Compute hash of incoming (httpMethod + path + query + body)
 * 2. Look up the fixture entries for that hash
 * 3. Return the next response in sequence (supports repeated identical calls)
 * 4. If no match, also try a legacy JSON-RPC lookup (method + params hash)
 * 5. If still no match, return a 404-like JSON-RPC error so callers see
 *    a clear signal rather than a hang
 */
export async function createReplayProxy(
  testName: string,
  options: {
    port?: number;
  } & IFixtureRootOption = {}
): Promise<IFixtureProxyHandle> {
  const { port = 8200, fixturesRoot = FIXTURES_ROOT } = options;

  const fixtureDir = getFixtureDir(testName, fixturesRoot);

  if (!fs.existsSync(path.join(fixtureDir, '_index.json'))) {
    throw new Error(
      `No fixtures found for test "${testName}" at ${fixtureDir}. ` +
        `Run the test in record mode first.`
    );
  }

  const fixtures = loadFixtures(fixtureDir, fixturesRoot);
  const grantedAccounts = grantedAccountsOf(fixtures);
  const callCounters = new Map<string, number>();
  let servedCount = 0;
  let missCount = 0;
  let pendingMisses: IReplayMiss[] = [];
  const holds = new Set<{ filter: (call: IJsonRpcCall) => boolean; released: Promise<void> }>();
  const failures = new Set<{ filter: (call: IJsonRpcCall) => boolean; remaining: number }>();
  const counters = new Set<{ filter: (call: IJsonRpcCall) => boolean; count: number }>();
  const postingKeyHolders = new Set<string>();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.text({ limit: '10mb', type: ['text/*'] }));

  app.get('/_status', (_req, res) => {
    res.json({
      status: 'fixture-proxy-replay',
      testName,
      served: servedCount,
      misses: missCount
    });
  });

  app.use(async (req, res) => {
    const httpMethod = req.method;
    const requestPath = req.path;
    const query = req.query as Record<string, unknown>;
    const reqBody =
      httpMethod === 'GET' || httpMethod === 'HEAD'
        ? undefined
        : typeof req.body === 'object' && req.body !== null && Object.keys(req.body).length === 0
          ? undefined
          : req.body;

    const jsonRpc = extractJsonRpc(reqBody);
    const label = jsonRpc?.method || `${httpMethod} ${requestPath}`;

    if (jsonRpc) {
      for (const counter of counters) if (counter.filter(jsonRpc)) counter.count++;
    }

    const failure = jsonRpc ? [...failures].find((f) => f.remaining > 0 && f.filter(jsonRpc)) : undefined;
    if (failure) {
      failure.remaining--;
      console.log(`[fixture-proxy:replay] ${label} → injected connection failure`);
      req.socket.destroy();
      return;
    }

    const requestHash = computeRequestHash(httpMethod, requestPath, query, reqBody);
    let entries = fixtures.get(requestHash);

    // Legacy fallback: if nothing found, try JSON-RPC params hash
    if ((!entries || entries.length === 0) && jsonRpc) {
      const legacyHash = computeParamsHash(jsonRpc.method, jsonRpc.params);
      entries = fixtures.get(legacyHash);
    }

    // A recording without lite.* calls was made against a node without lite support (every one
    // before lite.get_info existed): answer as such a node does, which is no miss.
    if ((!entries || entries.length === 0) && jsonRpc && isLiteApiCall(jsonRpc)) {
      res.status(200).json({
        id: (reqBody as { id?: unknown })?.id ?? 0,
        jsonrpc: '2.0',
        error: { code: -32601, message: 'Api not found lite' }
      });
      return;
    }

    // Likewise a recording without vote-free post reads or find_similar was made against a node without them.
    if ((!entries || entries.length === 0) && jsonRpc && (isVoteFreeCall(jsonRpc) || isFindSimilarCall(jsonRpc))) {
      res.status(200).json({
        id: (reqBody as { id?: unknown })?.id ?? 0,
        jsonrpc: '2.0',
        error: unknownMethodError(jsonRpc.method)
      });
      return;
    }

    // A recording without it answers as an empty blacklist does: no account is flagged on chain.
    if ((!entries || entries.length === 0) && jsonRpc && isOnChainCompromisedListCall(jsonRpc)) {
      res.status(200).json({ id: (reqBody as { id?: unknown })?.id ?? 0, jsonrpc: '2.0', result: [] });
      return;
    }

    if ((!entries || entries.length === 0) && jsonRpc && isFindTransactionCall(jsonRpc)) {
      res.status(200).json({ id: (reqBody as { id?: unknown })?.id ?? 0, jsonrpc: '2.0', result: { status: 'unknown' } });
      return;
    }

    if ((!entries || entries.length === 0) && jsonRpc && isOwnerHistoryRead(jsonRpc)) {
      res.status(200).json({ id: (reqBody as { id?: unknown })?.id ?? 0, jsonrpc: '2.0', result: { owner_auths: [] } });
      return;
    }

    if ((!entries || entries.length === 0) && jsonRpc && isGrantedAccountsRead(jsonRpc, grantedAccounts)) {
      res.status(200).json({ id: (reqBody as { id?: unknown })?.id ?? 0, jsonrpc: '2.0', result: { accounts: [] } });
      return;
    }

    if (!entries || entries.length === 0) {
      missCount++;
      pendingMisses.push(
        jsonRpc ? { method: label, hash: requestHash, params: jsonRpc.params } : { method: label, hash: requestHash }
      );
      console.warn(
        `[fixture-proxy:replay] MISS — no fixture for ${label} (hash: ${requestHash})`
      );
      res.status(200).json({
        id: (reqBody as { id?: unknown })?.id ?? 0,
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: `No recorded fixture for ${label}`
        }
      });
      return;
    }

    const callIndex = callCounters.get(requestHash) ?? 0;
    // Use modulo to cycle if more calls than recorded (e.g. polling)
    const entry = entries[callIndex % entries.length];
    callCounters.set(requestHash, callIndex + 1);
    servedCount++;

    console.log(
      `[fixture-proxy:replay] ${label} → fixture #${(callIndex % entries.length) + 1}/${entries.length}`
    );

    if (jsonRpc) {
      await Promise.all([...holds].filter((h) => h.filter(jsonRpc)).map((h) => h.released));
    }

    const status = entry.responseStatus ?? 200;
    const contentType = entry.responseContentType ?? 'application/json';
    res.setHeader('content-type', contentType);
    if (typeof entry.response === 'string') {
      res.status(status).send(entry.response);
    } else {
      const served =
        jsonRpc?.method === 'database_api.find_accounts'
          ? withFixturePostingKey(entry.response, postingKeyHolders)
          : entry.response;
      res.status(status).json(served);
    }
  });

  let server: Server;
  await new Promise<void>((resolve, reject) => {
    server = app.listen(port, (error?: Error) => {
      if (error) reject(error);
      else resolve();
    });
  });

  const totalEntries = Array.from(fixtures.values()).reduce((sum, arr) => sum + arr.length, 0);
  console.log(
    `[fixture-proxy:replay] Test "${testName}" — serving ${totalEntries} fixtures from ${fixtureDir}`
  );

  return {
    close: async () => {
      console.log(
        `[fixture-proxy:replay] Done — served ${servedCount}, misses ${missCount}`
      );
      // See the parallel comment in createFixtureProxy.close — without
      // these two drops, the next worker's listen() races the OS port
      // release and intermittently throws EADDRINUSE on multi-spec
      // replay runs that switch fixtureTestName per spec file.
      server.closeIdleConnections?.();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      server.closeAllConnections?.();
    },
    drainMisses: () => {
      const drained = pendingMisses;
      pendingMisses = [];
      return drained;
    },
    holdResponses: (filter) => {
      let release = () => {};
      const hold = { filter, released: new Promise<void>((resolve) => (release = resolve)) };
      holds.add(hold);
      return () => {
        holds.delete(hold);
        release();
      };
    },
    failRequests: (filter, times = Infinity) => {
      const failure = { filter, remaining: times };
      failures.add(failure);
      return () => {
        failures.delete(failure);
      };
    },
    countRequests: (filter) => {
      const counter = { filter, count: 0 };
      counters.add(counter);
      return { count: () => counter.count, stop: () => counters.delete(counter) };
    },
    servePostingKeyOf: (account) => {
      postingKeyHolders.add(account);
      return () => {
        postingKeyHolders.delete(account);
      };
    },
    port,
    url: `http://localhost:${port}`,
    fixtureDir,
    mode: 'replay'
  };
}
