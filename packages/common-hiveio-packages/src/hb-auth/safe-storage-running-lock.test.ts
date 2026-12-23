import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

/**
 * The lock state a page that started no worker tells, against Node's Web Locks: the pages holding
 * a worker are module instances of worker-release.ts of their own, as other tabs have.
 */
const STUBS: Record<string, string> = {
  './logging': 'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop, debug: noop });',
  '@beam-australia/react-env': "export default (name) => (name === 'BASE_PATH' ? '/blog' : undefined);"
};
const MODULES: Record<string, string> = {
  '@hive/ui/lib/storage-with-ttl': new URL('../../../ui/lib/storage-with-ttl.ts', import.meta.url).href,
  './worker-release': new URL('./worker-release.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

class MemoryStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

// A retired worker's end is worker-release.test.ts's: here it only takes the message
class FakeSharedWorker {
  readonly port = { postMessage: () => {} };
}

const storage = new MemoryStorage();
Object.assign(globalThis, {
  window: { location: { href: 'https://hive.blog/blog/trending' }, localStorage: storage },
  SharedWorker: FakeSharedWorker
});

const BLOG_WORKER = '/blog/auth/releasable-worker.js?storage=g1&idle=900';
const OTHER_BLOG_WORKER = '/blog/auth/releasable-worker.js?storage=g1&idle=3600';
const WALLET_WORKER = '/wallet/auth/releasable-worker.js?storage=g1&idle=900';

const { getRunningWorkersUnlockedUsers, recordWorkerUnlockedUsers } = await import('./safe-storage-running-lock.ts');

let pageCount = 0;
let releases: (() => void)[] = [];

/** Another page holding the worker at `workerUrl`, as its client does while it uses it */
async function holdInOtherPage(workerUrl: string): Promise<void> {
  const page: typeof import('./worker-release.ts') = await import(`./worker-release.ts?page=${++pageCount}`);
  const release = await page.holdWorker(workerUrl);
  assert.ok(release);
  releases.push(release);
}

const sorted = (users: ReadonlySet<string> | undefined) => users && [...users].sort();

describe('safe-storage lock told without a worker', () => {
  beforeEach(() => storage.clear());
  afterEach(async () => {
    releases.forEach((release) => release());
    releases = [];
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

  it('tells every key locked when no page holds a worker of the app, whatever was recorded before', async () => {
    recordWorkerUnlockedUsers(BLOG_WORKER, ['alice']);

    assert.deepEqual(sorted(await getRunningWorkersUnlockedUsers()), []);
  });

  it('tells the accounts the running workers were last recorded holding unlocked', async () => {
    await holdInOtherPage(BLOG_WORKER);
    await holdInOtherPage(OTHER_BLOG_WORKER);
    recordWorkerUnlockedUsers(BLOG_WORKER, ['alice']);
    recordWorkerUnlockedUsers(OTHER_BLOG_WORKER, ['bob']);

    assert.deepEqual(sorted(await getRunningWorkersUnlockedUsers()), ['alice', 'bob']);

    recordWorkerUnlockedUsers(BLOG_WORKER, []);
    assert.deepEqual(sorted(await getRunningWorkersUnlockedUsers()), ['bob']);
  });

  it('cannot tell while a running worker has answered no page yet', async () => {
    await holdInOtherPage(BLOG_WORKER);

    assert.equal(await getRunningWorkersUnlockedUsers(), undefined);
  });

  it("leaves out another app's workers, which do not sign for this one", async () => {
    await holdInOtherPage(WALLET_WORKER);
    recordWorkerUnlockedUsers(WALLET_WORKER, ['alice']);

    assert.deepEqual(sorted(await getRunningWorkersUnlockedUsers()), []);
  });

  it('cannot tell where the browser does not tell which workers run', async () => {
    const { SharedWorker } = globalThis as { SharedWorker?: unknown };
    Object.assign(globalThis, { SharedWorker: undefined });
    try {
      assert.equal(await getRunningWorkersUnlockedUsers(), undefined);
    } finally {
      Object.assign(globalThis, { SharedWorker });
    }
  });
});
