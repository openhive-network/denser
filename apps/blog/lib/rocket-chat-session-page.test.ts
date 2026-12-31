import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** The page denser's chat window loads from Rocket.Chat's origin, run against a stand-in browser and Rocket.Chat. */
const PAGE = readFileSync(new URL('../../../stack/rocketchat/denser-session.html', import.meta.url), 'utf8');
const SCRIPT = /<script>\n([\s\S]*)<\/script>/.exec(PAGE)?.[1] ?? '';

const USER_ID = 'Meteor.userId';
const TOKEN = 'Meteor.loginToken';
const loginOf = (user: string) => ({ [USER_ID]: `id-${user}`, [TOKEN]: `token-${user}` });

class FakeStorage extends Map<string, string> {
  getItem = (key: string) => this.get(key) ?? null;
  setItem = (key: string, value: string) => void this.set(key, value);
}

interface Loaded {
  /** The requests to Rocket.Chat, as `<method> <path> <whose login>` */
  requests: string[];
  stored: Record<string, string>;
  /** Where the page went on to */
  wentTo: string[];
  posted: unknown[];
  deletedDatabases: string[];
}

/** Loads the page with `fragment` in a frame whose storage holds `held`; Rocket.Chat takes `loginStatus` for a new login */
async function load(fragment: string, held: Record<string, string> = {}, { framed = true, loginStatus = 200 } = {}): Promise<Loaded> {
  const loaded: Loaded = { requests: [], stored: {}, wentTo: [], posted: [], deletedDatabases: [] };
  const localStorage = new FakeStorage(Object.entries(held));
  const fetch = async (path: string, { method = 'GET', headers = {}, body = '' }: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const login = headers['X-Auth-Token'] ?? JSON.parse(body).accessToken;
    loaded.requests.push(`${method} ${path} ${login}`);
    const name = login.replace(/^(token|pass)-/, '');
    if (path === '/api/v1/login') {
      return { ok: loginStatus === 200, status: loginStatus, json: async () => ({ data: { userId: `id-${name}`, authToken: `token-${name}` } }) };
    }
    return { ok: name !== 'ended', status: 200, json: async () => ({ username: name }) };
  };
  const window = { parent: { postMessage: (message: unknown) => loaded.posted.push(message) }, top: undefined as unknown };
  window.top = framed ? window.parent : window;
  const context = {
    window,
    localStorage,
    sessionStorage: new FakeStorage([['of', 'the last user']]),
    indexedDB: {
      databases: async () => [{ name: 'cache' }],
      deleteDatabase: (name: string) => loaded.deletedDatabases.push(name)
    },
    location: { hash: fragment, pathname: '/denser-session.html', replace: (to: string) => loaded.wentTo.push(to) },
    history: { replaceState: (_state: unknown, _title: string, url: string) => (context.location.hash = url.includes('#') ? url : '') },
    document: { getElementById: () => ({}) },
    fetch,
    URLSearchParams
  };
  vm.runInNewContext(SCRIPT, context);
  for (let turn = 0; turn < 50; turn++) await Promise.resolve();
  assert.equal(context.location.hash, '', 'the fragment is dropped');
  const { [TOKEN]: token = '', [USER_ID]: id = '' } = Object.fromEntries(localStorage);
  return { ...loaded, stored: { id, token } };
}

const FAILED = [{ type: 'denser-chat-sign-in-failed' }];
const NOTHING = { requests: [], wentTo: [], posted: [], deletedDatabases: [] };
const SIGN_IN = '#user=alice&pass=pass-alice';

/** The objects of the page's own context carry its prototypes */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

describe("Rocket.Chat's session page", () => {
  it('signs the user in and continues into Rocket.Chat', async () => {
    const { requests, stored, wentTo, posted } = await load(SIGN_IN);
    assert.deepEqual(requests, ['POST /api/v1/login pass-alice']);
    assert.deepEqual(stored, { id: 'id-alice', token: 'token-alice' });
    assert.deepEqual([wentTo, posted], [['/home'], []]);
  });

  it("keeps the user's own login", async () => {
    const { requests, stored, wentTo } = await load(SIGN_IN, loginOf('alice'));
    assert.deepEqual(requests, ['GET /api/v1/me token-alice']);
    assert.deepEqual([stored.token, wentTo], ['token-alice', ['/home']]);
  });

  it("ends another user's login, with all stored for it, before it signs in", async () => {
    const { requests, stored, deletedDatabases } = await load(SIGN_IN, { ...loginOf('bob'), private_key: 'of bob' });
    assert.deepEqual(requests, ['GET /api/v1/me token-bob', 'POST /api/v1/logout token-bob', 'POST /api/v1/login pass-alice']);
    assert.deepEqual([stored.token, deletedDatabases], ['token-alice', ['cache']]);
  });

  it('signs in anew when Rocket.Chat no longer takes the held login', async () => {
    const { requests, stored } = await load(SIGN_IN, loginOf('ended'));
    assert.equal(requests.at(-1), 'POST /api/v1/login pass-alice');
    assert.equal(stored.token, 'token-alice');
  });

  it('ends the login of the user it is told to, and of no one else', async () => {
    const ended = await load('#end=alice', loginOf('alice'));
    assert.deepEqual(ended.requests, ['GET /api/v1/me token-alice', 'POST /api/v1/logout token-alice']);
    assert.deepEqual([ended.stored, ended.wentTo], [{ id: '', token: '' }, []]);
    const kept = await load('#end=alice', loginOf('bob'));
    assert.deepEqual([kept.requests, kept.stored.token], [['GET /api/v1/me token-bob'], 'token-bob']);
  });

  it('tells the page around it when it cannot sign the user in', async () => {
    const refused = await load(SIGN_IN, {}, { loginStatus: 401 });
    assert.deepEqual([plain(refused.posted), refused.stored, refused.wentTo], [FAILED, { id: '', token: '' }, []]);
    const without = await load('#failed=yes', loginOf('alice'));
    assert.deepEqual([plain(without.posted), without.requests, without.wentTo], [FAILED, [], []]);
  });

  it('takes no login outside a frame', async () => {
    const { stored, ...rest } = await load(SIGN_IN, {}, { framed: false });
    assert.deepEqual(rest, { ...NOTHING, wentTo: ['/'] });
    assert.deepEqual(stored, { id: '', token: '' });
  });
});
