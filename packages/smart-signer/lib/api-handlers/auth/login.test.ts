import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { sealData } from 'iron-session';
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next';
import type { User } from '@smart-signer/types/common';

/**
 * `POST /api/auth/login` with the real challenge route, iron-session and proof checks. The chain
 * (account lookup, `verify_authority`), the key checks, the chat server and the logger are stood in.
 * The event lines are read from the console.
 */

const SITE = 'https://denser.example.org';
const PASSWORD = 'login-test-cookie-password-not-a-secret-0000';
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

interface Harness {
  /** Every API call the route made: `getAccount <name>` and `verify_authority` */
  apiCalls: string[];
  /** Every argument of every log line, at any level */
  logged: unknown[];
  /** What the account lookup throws, if anything */
  accountError?: Error;
  /** What `verify_authority` throws, if anything */
  verifyError?: Error;
  /** What the keys of the login transaction tell */
  loginKeys: { strict: boolean; signInPublicKey?: string; signingKeys: string[]; signedTransaction?: string };
  hiveAuth: boolean;
  chatProvider: string;
  allowedUsers: string[];
}
const OWN_KEY = {
  strict: true,
  signInPublicKey: 'STM-posting-key',
  signingKeys: ['STM-posting-key'],
  signedTransaction: '7369676e6564'
};
const harness: Harness = {
  apiCalls: [],
  logged: [],
  loginKeys: OWN_KEY,
  hiveAuth: true,
  chatProvider: 'matrix',
  allowedUsers: []
};
Object.assign(globalThis, { loginTestHarness: harness });

function stub(source: string): string {
  return `data:text/javascript,${encodeURIComponent(`const h = globalThis.loginTestHarness;\n${source}`)}`;
}

const LOGGER = `const log = (...args) => { h.logged.push(...args); };
export const getLogger = () => ({ trace: log, debug: log, info: log, warn: log, error: log, fatal: log });`;
const STUBS: Record<string, string> = {
  next: stub('export const NextApiHandler = undefined;'),
  '@smart-signer/types/common': stub(
    `export const User = undefined, IronSessionData = undefined, KeyType = { posting: 'posting', active: 'active' };
    export const LoginType = Object.fromEntries(
      ['hbauth', 'keychain', 'peakvault', 'metamask', 'google', 'hiveauth', 'wif', 'passkey'].map((name) => [name, name])
    );`
  ),
  '@hiveio/wax': stub("export const TTransactionPackType = { HF_26: 'hf26', LEGACY: 'legacy' };"),
  '@smart-signer/lib/validators/validate-hive-account-name': stub(
    `import { checkAccountNameFormat } from '${new URL('../../../../ui/lib/account-name-rules.ts', import.meta.url).href}';
    export const validateHiveAccountName = checkAccountNameFormat;`
  ),
  '@transaction/lib/wax-errors': stub("export const isTransportError = (error) => error?.name === 'WaxRequestError';"),
  '@transaction/lib/hive-api': stub(
    `export const getAccount = async (name) => {
      h.apiCalls.push('getAccount ' + name);
      if (h.accountError) throw h.accountError;
      return name === 'nobody' ? undefined : { name, profile: { profile_image: 'https://images.example.org/' + name } };
    };`
  ),
  '@transaction/lib/chain': stub(
    `export const getChain = async () => ({ api: { database_api: { verify_authority: async () => {
      h.apiCalls.push('verify_authority');
      if (h.verifyError) throw h.verifyError;
      return { valid: true };
    } } } });`
  ),
  '@smart-signer/lib/verify-login-challenge': stub(
    'export const verifyLoginChallenge = async (account, signatures) => (signatures.posting === "good" ? "STM-hiveauth-key" : null);'
  ),
  '@smart-signer/lib/auth/strict-login': stub('export const readLoginKeys = async () => h.loginKeys;'),
  '@smart-signer/lib/auth/known-login-type': stub(
    'export const isLoginTypeOffered = (loginType) => loginType !== "hiveauth" || h.hiveAuth;'
  ),
  '@hive/ui/lib/logging': stub(LOGGER),
  '@ui/lib/logging': stub(LOGGER),
  '@ui/config/public-vars': stub(`export const configuredSiteDomain = '${SITE}/';`),
  '@hive/ui/config/site': stub(
    `export const siteConfig = {
      openhiveChatIframeIntegrationEnable: true, openhiveChatAllowNonStrictLogin: false, openhiveChatClientId: 'openhive_chat',
      get chatProvider() { return h.chatProvider; },
      get openhiveChatAllowedUsers() { return h.allowedUsers; }
    };`
  ),
  '@smart-signer/lib/rocket-chat': stub(
    'export const getChatAuthToken = async (name) => ({ success: true, data: { authToken: "rc-" + name } });'
  ),
  '@smart-signer/lib/auth/chat-session-ender': stub(
    'export const chatSessionEnder = () => ({ sessionOf: () => undefined, end: async () => true });'
  )
};
const REAL: Record<string, string> = {
  '@smart-signer/lib/session': '../../session.ts',
  '@smart-signer/lib/auth/utils': '../../auth/utils.ts',
  '@smart-signer/lib/auth/login-refusal': '../../auth/login-refusal.ts',
  '@smart-signer/lib/csrf-protection': '../../csrf-protection.ts',
  '@smart-signer/lib/same-origin-request': '../../same-origin-request.ts',
  '@smart-signer/lib/event-logging': '../../event-logging.ts',
  '@ui/lib/account-name-rules': '../../../../ui/lib/account-name-rules.ts',
  '@ui/lib/log-fields': '../../../../ui/lib/log-fields.ts',
  '@smart-signer/lib/set-cookie': '../../set-cookie.ts',
  '@smart-signer/lib/account-info-cookie': '../../account-info-cookie.ts',
  '@smart-signer/lib/session-uid-cookie': '../../session-uid-cookie.ts',
  '@smart-signer/lib/auth/accounts': '../../auth/accounts.ts',
  '@smart-signer/lib/auth/chat-session': '../../auth/chat-session.ts',
  '@smart-signer/lib/auth/chat-eligibility': '../../auth/chat-eligibility.ts',
  '@smart-signer/lib/auth/login-proof': '../../auth/login-proof.ts',
  '@smart-signer/lib/auth/login-settings': '../../auth/login-settings.ts',
  '@smart-signer/lib/hiveauth/login-message': '../../hiveauth/login-message.ts',
  '@smart-signer/lib/api-handlers/auth/challenge': './challenge.ts',
  '@transaction/lib/describe-error': '../../../../transaction/lib/describe-error.ts',
  './set-cookie': '../../set-cookie.ts'
};

// Under node's type stripping the aliases do not resolve
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (STUBS[specifier]) return { url: STUBS[specifier], shortCircuit: true };
    const path = REAL[specifier];
    if (!path) return nextResolve(specifier, context);
    return { url: new URL(path, import.meta.url).href, shortCircuit: true };
  }
});

process.env.REACT_APP_APP_NAME = 'blog';
process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD = PASSWORD;
const { issueLoginChallenge, LOGIN_CHALLENGE_COOKIE } = await import('./challenge.ts');
const { loginUser } = await import('./login.ts');

interface Answer {
  status: number;
  body: unknown;
  message?: string;
  setCookies: string[];
}

const SAME_ORIGIN: Record<string, string> = { 'x-csrf-token': '1', 'sec-fetch-site': 'same-origin' };

async function call(
  handler: NextApiHandler,
  cookies: Record<string, string>,
  body?: unknown,
  requestHeaders = SAME_ORIGIN
): Promise<Answer> {
  const req = {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...requestHeaders,
      cookie: Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ')
    },
    cookies,
    socket: {},
    body
  };
  const headers = new Map<string, string | string[]>();
  const answer: Answer = { status: 200, body: undefined, setCookies: [] };
  const res = {
    headersSent: false,
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    setHeader(name: string, value: string | string[]) {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    json(value: unknown) {
      answer.body = value;
    }
  };
  try {
    // The handlers read the cookies, headers and body of the request and set headers and a JSON body
    await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  } catch (error) {
    const { status, message } = error as { status?: number; message?: string };
    answer.status = status ?? 500;
    answer.message = message;
  }
  answer.setCookies = [headers.get('set-cookie') ?? []].flat();
  return answer;
}

interface Browser {
  cookies: Record<string, string>;
  challenge: string;
}

/** A browser that fetched its login challenge from this deployment */
async function browserWithChallenge(): Promise<Browser> {
  const answer = await call(issueLoginChallenge, {});
  const [pair] = answer.setCookies[0].split(';');
  const seal = pair.slice(`${LOGIN_CHALLENGE_COOKIE}=`.length);
  return { cookies: { [LOGIN_CHALLENGE_COOKIE]: seal }, challenge: (answer.body as { loginChallenge: string }).loginChallenge };
}

const chainTime = (ms: number) => new Date(ms).toISOString().slice(0, 19);

interface LoginOptions {
  username?: string;
  loginType?: string;
  keyType?: 'posting' | 'active';
  challenge?: string;
}

/** The login transaction `toApi()` gives for `options`, as the sign-in dialog builds it */
function loginTransaction({ username = 'alice', loginType = 'keychain', keyType = 'posting', challenge = '' }: LoginOptions) {
  return {
    ref_block_num: 4660,
    ref_block_prefix: 305419896,
    expiration: chainTime(Date.now() + HOUR_MS),
    operations: [
      {
        type: 'custom_json_operation',
        value: {
          required_auths: keyType === 'active' ? [username] : [],
          required_posting_auths: keyType === 'posting' ? [username] : [],
          id: `denser_${loginType}`,
          json: JSON.stringify({ challenge })
        }
      }
    ],
    extensions: [],
    signatures: ['1f-posting-signature']
  };
}

function loginBody(tx: unknown, { username = 'alice', loginType = 'keychain', keyType = 'posting' }: LoginOptions = {}) {
  return {
    username,
    loginType,
    keyType,
    authenticateOnBackend: false,
    signatures: { posting: keyType === 'posting' ? '1f-posting-signature' : '', active: keyType === 'active' ? '1f-active' : '' },
    txJSON: typeof tx === 'string' ? tx : JSON.stringify(tx),
    pack: 'hf26'
  };
}

/** Signs in through `browser` with its challenge in a login transaction changed by `change` */
async function signIn(browser: Browser, change: (tx: ReturnType<typeof loginTransaction>) => unknown = (tx) => tx) {
  return call(loginUser, browser.cookies, loginBody(change(loginTransaction({ challenge: browser.challenge }))));
}

const customJson = (tx: ReturnType<typeof loginTransaction>) => tx.operations[0].value;

/** The event lines the route printed, each argument of `console.log` as one */
let eventLines: string[] = [];

beforeEach(() => {
  eventLines = [];
  mock.method(console, 'log', (line: unknown) => eventLines.push(String(line)));
  harness.apiCalls = [];
  harness.logged = [];
  harness.accountError = undefined;
  harness.verifyError = undefined;
  harness.loginKeys = OWN_KEY;
  harness.hiveAuth = true;
  harness.chatProvider = 'matrix';
  harness.allowedUsers = [];
});

afterEach(() => {
  mock.restoreAll();
  delete process.env.DENSER_SERVER_LOGIN_MESSAGE_PROOF;
  delete process.env.DENSER_SERVER_LOGIN_TYPES;
});

describe('a login transaction of the issued challenge', () => {
  it('opens a session flagged authenticateOnBackend, whatever the body says, and keeps the challenge cookie', async () => {
    const browser = await browserWithChallenge();
    const answer = await signIn(browser);
    assert.equal(answer.status, 200);
    const user = answer.body as User;
    assert.deepEqual(
      { username: user.username, authenticateOnBackend: user.authenticateOnBackend, strict: user.strict },
      { username: 'alice', authenticateOnBackend: true, strict: true }
    );
    assert.deepEqual(harness.apiCalls, ['getAccount alice', 'verify_authority']);
    assert.ok(answer.setCookies.some((cookie) => cookie.startsWith('blog_session=')));
    assert.ok(!answer.setCookies.some((cookie) => cookie.startsWith(`${LOGIN_CHALLENGE_COOKIE}=`)));
  });

  it('keeps in the session whose key signed: the own key, or that it was one of a granted account', async () => {
    const kept = async (loginKeys: Harness['loginKeys']) => {
      harness.loginKeys = loginKeys;
      const { signInPublicKey, grantedSignIn } = (await signIn(await browserWithChallenge())).body as User;
      return { signInPublicKey, grantedSignIn };
    };
    assert.deepEqual(await kept(OWN_KEY), { signInPublicKey: 'STM-posting-key', grantedSignIn: undefined });
    const granted = { strict: false, signingKeys: ['STM-app-key'] };
    assert.deepEqual(await kept(granted), { signInPublicKey: undefined, grantedSignIn: true });
    const both = { strict: false, signInPublicKey: 'STM-posting-key', signingKeys: ['STM-app-key', 'STM-posting-key'] };
    assert.deepEqual(await kept(both), { signInPublicKey: 'STM-posting-key', grantedSignIn: undefined });
    const unreadable = { strict: false, signingKeys: [] };
    assert.deepEqual(await kept(unreadable), { signInPublicKey: undefined, grantedSignIn: undefined });
  });

  it('takes a HiveAuth login with a transaction like any other: by the keys that signed it', async () => {
    const browser = await browserWithChallenge();
    const options = { loginType: 'hiveauth', challenge: browser.challenge };
    const answer = await call(loginUser, browser.cookies, loginBody(loginTransaction(options), options));
    const { strict, signInPublicKey, grantedSignIn } = answer.body as User;
    assert.deepEqual({ strict, signInPublicKey, grantedSignIn }, { strict: true, signInPublicKey: 'STM-posting-key', grantedSignIn: undefined });
  });

  it('signs in with the active key, the account as the only active authority', async () => {
    const browser = await browserWithChallenge();
    const options = { keyType: 'active', challenge: browser.challenge } as const;
    const answer = await call(loginUser, browser.cookies, loginBody(loginTransaction(options), options));
    assert.equal(answer.status, 200);
  });

  it('signs in from a device whose clock is 61 minutes off', async () => {
    for (const offMs of [-61 * MINUTE_MS, 61 * MINUTE_MS]) {
      const browser = await browserWithChallenge();
      const answer = await signIn(browser, (tx) => ({ ...tx, expiration: chainTime(Date.now() + HOUR_MS + offMs) }));
      assert.equal(answer.status, 200);
    }
  });
});

describe('the challenge cookie', () => {
  it('refuses with 401, before any API call, a cookie written by the client', async () => {
    for (const value of ['any text', crypto.randomUUID(), `${SITE}#${crypto.randomUUID()}`]) {
      const forged = { cookies: { [LOGIN_CHALLENGE_COOKIE]: value }, challenge: value };
      assert.equal((await signIn(forged)).status, 401);
    }
    assert.equal((await signIn({ cookies: {}, challenge: '' })).status, 401);
    assert.deepEqual(harness.apiCalls, []);
  });

  it('refuses a challenge sealed for another origin, or older than its lifetime', async () => {
    const sealedCookie = async (challenge: string, issuedAt: number) => ({
      cookies: { [LOGIN_CHALLENGE_COOKIE]: await sealData({ challenge, issuedAt }, { password: PASSWORD, ttl: 3600 }) },
      challenge
    });
    const otherSite = await sealedCookie(`https://other.example.org#${crypto.randomUUID()}`, Date.now());
    assert.equal((await signIn(otherSite)).status, 401);
    const expired = await sealedCookie(`${SITE}#${crypto.randomUUID()}`, Date.now() - 601 * 1000);
    assert.equal((await signIn(expired)).status, 401);
    assert.deepEqual(harness.apiCalls, []);
  });

  it('refuses a proof made for another challenge, of this or another deployment', async () => {
    const browser = await browserWithChallenge();
    const other = await browserWithChallenge();
    assert.equal((await signIn({ ...browser, challenge: other.challenge })).status, 401);
    const elsewhere = `https://look-alike.example.org#${crypto.randomUUID()}`;
    assert.equal((await signIn({ ...browser, challenge: elsewhere })).status, 401);
    assert.deepEqual(harness.apiCalls, []);
  });
});

describe('the shape of the login transaction', () => {
  const refusedShapes: Record<string, (tx: ReturnType<typeof loginTransaction>) => unknown> = {
    'the operation id of another login type': (tx) => ({ ...tx, operations: [{ ...tx.operations[0], value: { ...customJson(tx), id: 'denser_hiveauth' } }] }),
    'the follow operation id': (tx) => ({ ...tx, operations: [{ ...tx.operations[0], value: { ...customJson(tx), id: 'follow' } }] }),
    'an extra json key': (tx) => {
      const { challenge } = JSON.parse(customJson(tx).json);
      return { ...tx, operations: [{ ...tx.operations[0], value: { ...customJson(tx), json: JSON.stringify({ challenge, more: 1 }) } }] };
    },
    'a challenge named twice': (tx) => {
      const json = customJson(tx).json.replace('{', '{"challenge":"another",');
      return { ...tx, operations: [{ ...tx.operations[0], value: { ...customJson(tx), json } }] };
    },
    'a reference block number over 16 bits': (tx) => ({ ...tx, ref_block_num: tx.ref_block_num + 2 ** 16 }),
    'a reference block prefix over 32 bits': (tx) => ({ ...tx, ref_block_prefix: tx.ref_block_prefix + 2 ** 32 }),
    'a negative reference block prefix': (tx) => ({ ...tx, ref_block_prefix: tx.ref_block_prefix - 2 ** 32 }),
    'a reference block prefix as text': (tx) => ({ ...tx, ref_block_prefix: String(tx.ref_block_prefix) }),
    'both authority kinds': (tx) => ({ ...tx, operations: [{ ...tx.operations[0], value: { ...customJson(tx), required_auths: ['alice'] } }] }),
    'another account as authority': (tx) => ({ ...tx, operations: [{ ...tx.operations[0], value: { ...customJson(tx), required_posting_auths: ['bob'] } }] }),
    'a second operation': (tx) => ({ ...tx, operations: [tx.operations[0], tx.operations[0]] }),
    'another operation type': (tx) => ({ ...tx, operations: [{ ...tx.operations[0], type: 'comment_operation' }] }),
    'a transaction read back from a block': (tx) => ({ ...tx, block_num: 90000000, transaction_id: 'ab12', transaction_num: 3 })
  };

  for (const [name, change] of Object.entries(refusedShapes)) {
    it(`refuses with 401 ${name}, before any API call`, async () => {
      const answer = await signIn(await browserWithChallenge(), change);
      assert.equal(answer.status, 401);
      assert.deepEqual(harness.apiCalls, []);
    });
  }

  it('refuses an expiration more than 24 hours off with the device clock text', async () => {
    for (const offMs of [25 * HOUR_MS, -25 * HOUR_MS]) {
      const answer = await signIn(await browserWithChallenge(), (tx) => ({ ...tx, expiration: chainTime(Date.now() + offMs) }));
      assert.equal(answer.status, 401);
      assert.match(answer.message ?? '', /date and time/);
    }
    assert.deepEqual(harness.apiCalls, []);
  });

  it('answers 400 to a txJSON that is not JSON', async () => {
    const browser = await browserWithChallenge();
    assert.equal((await call(loginUser, browser.cookies, loginBody('{not json'))).status, 400);
  });

  it('refuses with 401 a signature that does not verify', async () => {
    harness.verifyError = new Error('Missing Posting Authority alice');
    assert.equal((await signIn(await browserWithChallenge())).status, 401);
  });
});

describe('the message form', () => {
  const hiveAuthBody = (signature = 'good') => ({
    ...loginBody('null', { loginType: 'hiveauth' }),
    signatures: { posting: signature, active: '' }
  });

  it('is refused with 403 unless DENSER_SERVER_LOGIN_MESSAGE_PROOF is yes', async () => {
    const browser = await browserWithChallenge();
    assert.equal((await call(loginUser, browser.cookies, hiveAuthBody())).status, 403);
  });

  it('is refused with 403 while HiveAuth is off', async () => {
    process.env.DENSER_SERVER_LOGIN_MESSAGE_PROOF = 'yes';
    harness.hiveAuth = false;
    const browser = await browserWithChallenge();
    assert.equal((await call(loginUser, browser.cookies, hiveAuthBody())).status, 403);
  });

  it('is refused with 403 for any other login type', async () => {
    process.env.DENSER_SERVER_LOGIN_MESSAGE_PROOF = 'yes';
    const browser = await browserWithChallenge();
    const body = { ...hiveAuthBody(), loginType: 'keychain' };
    assert.equal((await call(loginUser, browser.cookies, body)).status, 403);
  });

  it('signs in with a signature of the issued challenge while HiveAuth and the setting are on', async () => {
    process.env.DENSER_SERVER_LOGIN_MESSAGE_PROOF = 'yes';
    const browser = await browserWithChallenge();
    const answer = await call(loginUser, browser.cookies, hiveAuthBody());
    assert.equal(answer.status, 200);
    assert.deepEqual(
      { authenticateOnBackend: (answer.body as User).authenticateOnBackend, strict: (answer.body as User).strict },
      { authenticateOnBackend: true, strict: false }
    );
    assert.equal((await call(loginUser, browser.cookies, hiveAuthBody('bad'))).status, 401);
  });
});

describe('DENSER_SERVER_LOGIN_TYPES', () => {
  it('refuses with 403 the login types it does not name', async () => {
    process.env.DENSER_SERVER_LOGIN_TYPES = 'hbauth, wif';
    assert.equal((await signIn(await browserWithChallenge())).status, 403);
    process.env.DENSER_SERVER_LOGIN_TYPES = 'hbauth,keychain';
    assert.equal((await signIn(await browserWithChallenge())).status, 200);
  });
});

describe('the chat token at sign-in', () => {
  it('is minted only for a user the allowed users list names', async () => {
    harness.chatProvider = 'rocketchat';
    harness.allowedUsers = ['bob'];
    const alice = (await signIn(await browserWithChallenge())).body as User;
    assert.deepEqual([alice.chatAuthToken, alice.oauthConsent], ['', {}]);

    harness.allowedUsers = [];
    const everyone = (await signIn(await browserWithChallenge())).body as User;
    assert.deepEqual([everyone.chatAuthToken, everyone.oauthConsent], ['rc-alice', { openhive_chat: true }]);
  });
});

describe('logging', () => {
  it("no log line holds the login request's signatures or transaction, when the API call fails", async () => {
    const browser = await browserWithChallenge();
    const body = loginBody(loginTransaction({ challenge: browser.challenge }));
    harness.verifyError = Object.assign(new Error('fetch failed'), { name: 'WaxRequestError', request: body });
    assert.equal((await call(loginUser, browser.cookies, body)).status, 401);

    assert.ok(harness.logged.length > 0);
    for (const arg of harness.logged) {
      assert.notEqual(typeof arg, 'object');
      assert.ok(!String(arg).includes('1f-posting-signature'), `logged: ${String(arg)}`);
      assert.ok(!String(arg).includes(browser.challenge), `logged: ${String(arg)}`);
    }
    assert.ok(harness.logged.includes('WaxRequestError: fetch failed'));
  });
});

describe('the event line of a login', () => {
  const IP = '203.0.113.7';
  const UID = '0b6f2c1e-6a53-4c8e-9d2f-3f1f6f0e7a11';
  /** Shaped like a private key, and none */
  const PASTED_KEY = `5J${'Example'.repeat(7)}`;
  const HEADERS = { ...SAME_ORIGIN, 'x-forwarded-for': `${IP}, 10.0.0.1` };
  const refusedLine = (status: number, reason: string, account = 'alice', loginType = 'keychain') =>
    `ip=${IP} account=${account} login_type=${loginType} uuid=${UID} status=${status} reason=${reason} LOGIN_REFUSED`;

  /** The status and event lines of a login with `body`, made from the login transaction of a new challenge */
  async function login(body: (browser: Browser) => unknown, headers: Record<string, string> = HEADERS, uid = UID) {
    const browser = await browserWithChallenge();
    const { status } = await call(loginUser, { ...browser.cookies, session_uid: uid }, body(browser), headers);
    return { status, lines: eventLines };
  }
  const validBody = ({ challenge }: Browser) => loginBody(loginTransaction({ challenge }));
  const changedBody = (change: Record<string, unknown>) => (browser: Browser) => ({ ...validBody(browser), ...change });

  it('is the LOGIN line alone for a login that opens a session', async () => {
    assert.deepEqual(await login(validBody), {
      status: 200,
      lines: [
        `ip=${IP} account=alice login_type=keychain uuid=${UID} key=posting signer=own pubkey=STM-posting-key tx=c2lnbmVk LOGIN`
      ]
    });
  });

  it('tells a login signed with a key of an account the account grants its authority to', async () => {
    const lineOf = (signature: string) => `ip=${IP} account=alice login_type=keychain uuid=${UID} key=posting ${signature} LOGIN`;
    harness.loginKeys = { strict: false, signingKeys: ['STM-app-key'], signedTransaction: '617070' };
    assert.deepEqual((await login(validBody)).lines, [lineOf('signer=granted pubkey=STM-app-key tx=YXBw')]);
    eventLines = [];
    harness.loginKeys = { strict: false, signingKeys: [] };
    assert.deepEqual((await login(validBody)).lines, [lineOf('signer=unknown pubkey=n/a tx=n/a')]);
  });

  it('leaves out a transaction a client padded', async () => {
    harness.loginKeys = { ...OWN_KEY, signedTransaction: '00'.repeat(751) };
    const [line] = (await login(validBody)).lines;
    assert.match(line, / pubkey=STM-posting-key tx=n\/a LOGIN$/);
  });

  it('names a request refused before its challenge is read', async () => {
    const { 'x-csrf-token': _token, ...withoutCsrf } = HEADERS;
    assert.deepEqual(await login(validBody, withoutCsrf), { status: 400, lines: [refusedLine(400, 'no_csrf_header')] });
    eventLines = [];
    const crossOrigin = { ...HEADERS, 'sec-fetch-site': 'cross-site' };
    assert.deepEqual(await login(validBody, crossOrigin), { status: 403, lines: [refusedLine(403, 'cross_origin')] });
  });

  it('names a missing challenge, whatever the body is', async () => {
    const bodies: [unknown, string, string][] = [
      [loginBody({}), 'alice', 'keychain'],
      [{ username: PASTED_KEY, loginType: PASTED_KEY }, 'n/a', 'n/a'],
      [{ username: ['alice'], loginType: { name: 'wif' } }, 'n/a', 'n/a'],
      [PASTED_KEY, 'n/a', 'n/a'],
      [null, 'n/a', 'n/a'],
      ['', 'n/a', 'n/a']
    ];
    for (const [body, account, loginType] of bodies) {
      eventLines = [];
      assert.equal((await call(loginUser, { session_uid: UID }, body, HEADERS)).status, 401);
      assert.deepEqual(eventLines, [refusedLine(401, 'no_challenge', account, loginType)]);
    }
  });

  it('names the fields the schema refused, never their values', async () => {
    const refused: [Record<string, unknown>, string][] = [
      [{ username: PASTED_KEY }, refusedLine(400, 'invalid_fields:username', 'n/a')],
      [{ loginType: PASTED_KEY }, refusedLine(400, 'invalid_fields:loginType', 'alice', 'n/a')],
      [{ keyType: PASTED_KEY, pack: PASTED_KEY }, refusedLine(400, 'invalid_fields:keyType,pack')],
      [{ signatures: { posting: 1 } }, refusedLine(400, 'invalid_fields:signatures')]
    ];
    for (const [change, line] of refused) {
      eventLines = [];
      // The route leaves the schema's error to apiHandler, which answers 400
      await login(changedBody(change));
      assert.deepEqual(eventLines, [line]);
    }
    eventLines = [];
    await login(() => PASTED_KEY);
    assert.deepEqual(eventLines, [refusedLine(400, 'invalid_body', 'n/a', 'n/a')]);
  });

  it('names what is wrong with the proof', async () => {
    const withTx = (change: object) => (browser: Browser) =>
      loginBody({ ...loginTransaction({ challenge: browser.challenge }), ...change });
    const refused: [(browser: Browser) => unknown, number, string][] = [
      [changedBody({ txJSON: '{not json' }), 400, 'tx_not_json'],
      [changedBody({ txJSON: '' }), 403, 'no_transaction'],
      [withTx({ operations: [] }), 401, 'wrong_transaction'],
      [withTx({ expiration: chainTime(Date.now() + 25 * HOUR_MS) }), 401, 'wrong_clock']
    ];
    for (const [body, status, reason] of refused) {
      eventLines = [];
      assert.deepEqual(await login(body), { status, lines: [refusedLine(status, reason)] });
    }
  });

  it('names a login type the deployment does not accept', async () => {
    process.env.DENSER_SERVER_LOGIN_TYPES = 'hbauth';
    assert.deepEqual(await login(validBody), { status: 403, lines: [refusedLine(403, 'login_type_not_accepted')] });
  });

  it('names an unknown account and a refused signature', async () => {
    const nobody = ({ challenge }: Browser) =>
      loginBody(loginTransaction({ username: 'nobody', challenge }), { username: 'nobody' });
    assert.deepEqual(await login(nobody), { status: 404, lines: [refusedLine(404, 'no_such_account', 'nobody')] });

    eventLines = [];
    harness.verifyError = new Error('Missing Posting Authority alice');
    assert.deepEqual(await login(validBody), { status: 401, lines: [refusedLine(401, 'signature_refused')] });
  });

  it('names a refused HiveAuth message signature', async () => {
    process.env.DENSER_SERVER_LOGIN_MESSAGE_PROOF = 'yes';
    const body = { ...loginBody('null', { loginType: 'hiveauth' }), signatures: { posting: 'bad', active: '' } };
    assert.deepEqual(await login(() => body), {
      status: 401,
      lines: [refusedLine(401, 'signature_refused', 'alice', 'hiveauth')]
    });
  });

  it('tells an API node outage from guessing', async () => {
    const outage = Object.assign(new Error('fetch failed'), { name: 'WaxRequestError' });
    harness.verifyError = outage;
    assert.deepEqual(await login(validBody), { status: 401, lines: [refusedLine(401, 'api_unavailable')] });

    eventLines = [];
    harness.accountError = outage;
    assert.deepEqual(await login(validBody), { status: 500, lines: [refusedLine(500, 'api_unavailable')] });

    eventLines = [];
    harness.accountError = new Error('anything else');
    assert.deepEqual(await login(validBody), { status: 500, lines: [refusedLine(500, 'server_error')] });
  });

  it('prints neither a forged address nor a forged session id, refused or not', async () => {
    const headers = { ...HEADERS, 'x-forwarded-for': '203.0.113.9 account=bob' };
    const uid = `${UID}\nip=203.0.113.9 account=bob login_type=wif uuid=${UID} LOGIN`;
    await login(changedBody({ txJSON: '' }), headers, uid);
    await login(validBody, headers, uid);
    const [refused, signedIn, ...others] = eventLines;
    assert.equal(refused, 'ip=unknown account=alice login_type=keychain uuid=n/a status=403 reason=no_transaction LOGIN_REFUSED');
    // The sign-in gives the browser an id of its own in place of the one no line prints
    assert.match(
      signedIn,
      /^ip=unknown account=alice login_type=keychain uuid=[0-9a-f-]{36} key=posting signer=own pubkey=STM-posting-key tx=c2lnbmVk LOGIN$/
    );
    assert.ok(!signedIn.includes(UID));
    assert.deepEqual(others, []);
  });

  it('a session id that is no UUID is replaced at sign-in, a UUID is kept', async () => {
    const newIds = async (uid: string) => {
      const browser = await browserWithChallenge();
      const { setCookies } = await call(loginUser, { ...browser.cookies, session_uid: uid }, validBody(browser), HEADERS);
      return setCookies.filter((cookie) => /^session_uid=[0-9a-f-]{36};/.test(cookie)).length;
    };
    assert.equal(await newIds('made up'), 1);
    assert.equal(await newIds(UID), 0);
  });
});
