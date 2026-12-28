import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

interface StoredUser {
  isLoggedIn: boolean;
  username: string;
  loginType?: string;
  keyType?: string;
  authenticateOnBackend?: boolean;
}
interface ServerSession {
  user?: string;
  accounts: string[];
}

const signedIn = (username: string, loginType = 'wif'): StoredUser => ({
  isLoggedIn: true,
  username,
  loginType,
  keyType: 'posting',
  authenticateOnBackend: true
});
const SIGNED_OUT: StoredUser = { isLoggedIn: false, username: '' };

/** The browser: `queries` is the page's query cache; `asked` and `errors` are what the user saw and the log got */
const h = {
  queries: new Map<string, unknown>(),
  /** The session cookie's content. An answer sets it from the cookie its request carried, as iron-session does */
  session: { accounts: [] } as ServerSession,
  requests: [] as string[],
  /** Runs once the server handled the request to the path, before its answer arrives */
  beforeAnswer: {} as Record<string, () => void | Promise<void>>,
  whileLoadingSigner: () => {},
  signatures: 0,
  errors: [] as unknown[],
  serve
};

/** The auth routes, as far as the session's user and accounts go */
async function serve(path: string, init: { body?: string }): Promise<unknown> {
  h.requests.push(path);
  const body = init.body ? JSON.parse(init.body) : {};
  const carried = h.session;
  let next: ServerSession = { accounts: [] };
  let refused = false;
  if (path === '/api/auth/login') {
    const accounts = carried.accounts.filter((name) => name !== body.username);
    next = { user: body.username, accounts: [...accounts, body.username] };
  } else if (path === '/api/auth/switch') {
    refused = body.authenticateOnBackend && !carried.accounts.includes(body.username);
    next = { user: body.authenticateOnBackend ? body.username : undefined, accounts: carried.accounts };
  }
  const meanwhile = h.beforeAnswer[path];
  delete h.beforeAnswer[path];
  await meanwhile?.();
  if (refused) throw new FetchError({ message: 'refused', response: new Response(null, { status: 401 }), data: { error: 'refused' } });
  h.session = next;
  return next.user ? signedIn(next.user, body.loginType ?? 'hbauth') : SIGNED_OUT;
}

const storage = new Map<string, string>();
Object.assign(globalThis, {
  lateSessionHarness: h,
  window: globalThis,
  addEventListener() {},
  removeEventListener() {},
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  }
});

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.lateSessionHarness;\n${source}`)}`;
const LOGGING = harness(
  'const noop = () => {}; export const getLogger = () => ({ error: (error) => h.errors.push(error), warn: noop, info: noop, debug: noop });'
);
const STUBS: Record<string, string> = {
  // Each hook runs once, as on the first render
  react: harness(
    'export const useCallback = (fn) => fn, useMemo = (fn) => fn(), useRef = (current) => ({ current }),' +
      ' useState = (value) => [value, () => {}], useEffect = (fn) => { fn(); }; export let MutableRefObject;'
  ),
  '@tanstack/react-query': harness(
    'export const useQueryClient = () => ({ getQueryData: ([key]) => h.queries.get(key), setQueryData: ([key], value) => h.queries.set(key, value) });' +
      ' export const useMutation = (options) => ({ mutateAsync: async (params) => {' +
      ' let answer; try { answer = await options.mutationFn(params); } catch (error) { options.onError(error, params); throw error; }' +
      ' options.onSuccess(answer, params); return answer; } });'
  ),
  '@smart-signer/types/common': harness(
    'export const KeyType = { posting: "posting", active: "active" }; export const LoginType = { wif: "wif", hbauth: "hbauth", hiveauth: "hiveauth" }; export let User;'
  ),
  '@smart-signer/lib/auth/utils': harness('export let PostLoginSchema, Signatures;'),
  '@smart-signer/lib/verify-login': harness('export const verifyLogin = async ({ username }) => ({ isLoggedIn: true, username, authenticateOnBackend: false });'),
  '@smart-signer/lib/fetch-json': harness(
    'export class FetchError extends Error { constructor({ message, response }) { super(message); this.response = response; } }' +
      ' export const fetchJson = (path, init) => h.serve(path, init);'
  ),
  '@smart-signer/lib/auth/user-localstore': harness(
    'const read = (key, none) => JSON.parse(localStorage.getItem(key) ?? JSON.stringify(none));' +
      ' export const getUser = () => read("user", { isLoggedIn: false, username: "" }), getAccounts = () => read("accounts", []);'
  ),
  '@smart-signer/lib/auth/active-user': harness(
    'export const setAccounts = (client, accounts) => { client.setQueryData(["accounts"], accounts); localStorage.setItem("accounts", JSON.stringify(accounts)); };' +
      ' export const setActiveUser = (client, user) => { client.setQueryData(["user"], user); localStorage.setItem("user", JSON.stringify(user)); };'
  ),
  '@smart-signer/lib/query-keys': harness('export const QUERY_KEY = { user: "user", accounts: "accounts" };'),
  '@smart-signer/lib/auth/account-sync': harness('export const postAccountsChanged = () => {};'),
  '@smart-signer/lib/auth/destroy-signer': harness('export const destroyAccountSigner = async () => {};'),
  '@smart-signer/lib/auth/forget-account': harness('export const forgetAccount = () => {};'),
  '@smart-signer/lib/utils': harness('export const isStorageAvailable = () => true;'),
  '@smart-signer/lib/use-signer': harness('export const useSigner = () => ({ signerOptions: {} });'),
  '@smart-signer/lib/auth/login-challenge': harness('export const fetchLoginChallenge = async () => "challenge";'),
  '@smart-signer/lib/login-operation': harness('export const getOperationForLogin = async () => ({});'),
  '@smart-signer/lib/signer/get-signer': harness(
    'export const getSigner = () => { h.whileLoadingSigner(); return { pack: 1, signTransaction: async () => { h.signatures += 1; return "signature"; } }; };'
  ),
  '@transaction/lib/chain': harness(
    'export const getChain = async () => ({ createTransaction: async () => ({ pushOperation() {}, validate() {}, addSignature() {}, sigDigest: "", transaction: {}, toApi: () => "{}" }) });'
  ),
  '@hiveio/wax': harness('export let operation;'),
  '@smart-signer/lib/signer/safe-storage-keys': harness(
    'export const SAFE_STORAGE_KEYS_CHANGED_EVENT = "keys-changed", getSafeStorageKeyTypes = async () => ["posting"], notifySafeStorageKeysChanged = () => {};'
  ),
  '@smart-signer/lib/signer/key-protection-signals': harness(
    'export const PLAINTEXT_KEY_USED_EVENT = "key-used", SAFE_STORAGE_SESSION_REQUESTED_EVENT = "requested", takeSafeStorageSessionRequest = () => true;'
  ),
  '@smart-signer/lib/auth/key-protection': harness('export const protectStoredKeys = async () => "none";'),
  '@smart-signer/lib/auth/key-protection-browser': harness(
    'export const browserSteps = () => ({}), forgetSavedKeys = async () => false, forgetTabKeysOnceSavedForgotten = () => {}, hasSavedKeys = () => false;'
  ),
  '@smart-signer/lib/auth/key-protection-reminder': harness('export const isKeyProtectionSnoozed = () => false;'),
  '@smart-signer/lib/auth/last-safe-storage-user': harness('export const recordSignInMethod = () => {};'),
  '@smart-signer/lib/i18n': harness('export const SMART_SIGNER_NAMESPACE = "smart-signer";'),
  '@ui/config/site': harness('export const siteConfig = { loginAuthenticateOnBackend: true };'),
  '@ui/components/hooks/use-toast': harness('export const toast = () => {};'),
  '@ui/lib/i18n-client': harness('export const useSharedTranslation = () => ({ t: String });'),
  '@ui/lib/app-api-path': harness('export const appApiPath = (path) => path;'),
  '@ui/lib/logging': LOGGING,
  '@hive/ui/lib/logging': LOGGING,
  './logging': LOGGING
};
const ALIASES: [string, string][] = [
  ['@smart-signer/', '../../'],
  ['@transaction/', '../../../transaction/'],
  ['@hive/ui/', '../../../ui/'],
  ['@ui/', '../../../ui/'],
  ['@hive/common-hiveio-packages/', '../../../common-hiveio-packages/src/hb-auth/']
];
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return { url: stub, shortCircuit: true };
    const alias = ALIASES.find(([prefix]) => specifier.startsWith(prefix));
    if (!alias) return nextResolve(specifier, context);
    const base = new URL(alias[1] + specifier.slice(alias[0].length), import.meta.url).href;
    const url = ['.ts', '.tsx'].map((extension) => base + extension).find((file) => existsSync(fileURLToPath(file)));
    if (url === undefined) throw new Error(`No file for ${specifier}`);
    return { url, shortCircuit: true };
  },
  load(url, context, nextLoad) {
    // Node strips the types of .ts files only; these hold no JSX
    if (!url.endsWith('.tsx')) return nextLoad(url, context);
    return { format: 'module-typescript', source: readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
  }
});

const { FetchError } = await import('@smart-signer/lib/fetch-json');
const { advanceSignOutEpoch } = await import('@hive/common-hiveio-packages/sign-out-epoch');
const { SignedOutError } = await import('@transaction/lib/signed-out');
const { useKeyProtection: mountKeyProtection } = await import('./use-key-protection.ts');
const { useSwitchAccount: switchAccountMutation } = await import('./use-switch-account.ts');
const { useSignIn: signInMutation } = await import('@smart-signer/lib/auth/use-sign-in');

const readStored = (key: string) => JSON.parse(storage.get(key) ?? 'null');

/** What the browser and the server hold with `accounts` signed in, the last one active */
function signInAccounts(...accounts: StoredUser[]) {
  const user = accounts[accounts.length - 1];
  storage.set('user', JSON.stringify(user));
  storage.set('accounts', JSON.stringify(accounts));
  h.queries.set('user', user);
  h.session = { user: user.username, accounts: accounts.map(({ username }) => username) };
}

/** A sign-out in another tab, whose logout the server answered; this tab has not heard of it */
function signOutInAnotherTab() {
  advanceSignOutEpoch();
  storage.set('user', JSON.stringify(SIGNED_OUT));
  storage.set('accounts', '[]');
  h.session = { accounts: [] };
}

/** Lets what the hooks started, which nothing awaits, settle */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function signInInBackground() {
  mountKeyProtection(signedIn('alice') as never);
  await settle();
}

beforeEach(() => {
  storage.clear();
  h.queries.clear();
  h.requests = [];
  h.beforeAnswer = {};
  h.whileLoadingSigner = () => {};
  h.signatures = 0;
  h.errors = [];
});

describe('the background sign-in through safe storage', () => {
  beforeEach(() => signInAccounts(signedIn('alice')));

  it('stores the safe storage session', async () => {
    await signInInBackground();

    assert.equal(readStored('user').loginType, 'hbauth');
    assert.deepEqual(h.session, { user: 'alice', accounts: ['alice'] });
    assert.deepEqual(h.requests, ['/api/auth/login']);
  });

  it('stores nothing, and ends the session it opened, when the user signed out before the answer', async () => {
    h.beforeAnswer['/api/auth/login'] = signOutInAnotherTab;
    await signInInBackground();

    assert.deepEqual(readStored('user'), SIGNED_OUT);
    assert.deepEqual(readStored('accounts'), []);
    assert.equal((h.queries.get('user') as StoredUser).loginType, 'wif');
    assert.deepEqual(h.session, { accounts: [] });
    assert.deepEqual(h.requests, ['/api/auth/login', '/api/auth/logout']);
  });

  it('signs and sends nothing when the user signed out before it signed', async () => {
    h.whileLoadingSigner = signOutInAnotherTab;
    await signInInBackground();

    assert.equal(h.signatures, 0);
    assert.deepEqual(h.requests, []);
  });

  it('leaves the same account signed in by hand meanwhile as it is', async () => {
    h.beforeAnswer['/api/auth/login'] = () => {
      signOutInAnotherTab();
      signInAccounts(signedIn('alice', 'keychain'));
    };
    await signInInBackground();

    assert.equal(readStored('user').loginType, 'keychain');
    assert.equal(h.session.user, 'alice');
    assert.ok(!h.requests.includes('/api/auth/logout'));
  });

  it('has the server act as the account switched to meanwhile', async () => {
    signInAccounts(signedIn('bob'), signedIn('alice'));
    h.beforeAnswer['/api/auth/login'] = () => {
      storage.set('user', JSON.stringify(signedIn('bob')));
    };
    await signInInBackground();

    assert.equal(readStored('user').username, 'bob');
    assert.equal(h.session.user, 'bob');
    assert.ok(!h.requests.includes('/api/auth/logout'));
  });

  it('ends its own session when its cookie replaced that of another account signed in by hand meanwhile', async () => {
    h.beforeAnswer['/api/auth/login'] = () => {
      signOutInAnotherTab();
      signInAccounts(signedIn('bob'));
    };
    await signInInBackground();

    assert.equal(readStored('user').username, 'bob');
    assert.deepEqual(readStored('accounts').map(({ username }: StoredUser) => username), ['bob']);
    assert.deepEqual(h.session, { accounts: [] });
  });
});

describe('a sign-in started by hand', () => {
  const signIn = () => {
    const { mutateAsync } = signInMutation() as unknown as { mutateAsync: (params: unknown) => Promise<unknown> };
    return mutateAsync({ data: { username: 'alice', loginType: 'hbauth', authenticateOnBackend: true } });
  };

  it('stores its user when no one is signed in', async () => {
    await signIn();

    assert.equal(readStored('user').username, 'alice');
    assert.equal(h.session.user, 'alice');
  });

  it('stores its user also when a sign-out ends the session of another one meanwhile', async () => {
    signInAccounts(signedIn('bob'));
    h.beforeAnswer['/api/auth/login'] = signOutInAnotherTab;
    await signIn();

    assert.equal(readStored('user').username, 'alice');
  });
});

describe('an account switch', () => {
  const failures: string[] = [];
  const switchTo = (username: string) => {
    const mutation = switchAccountMutation({ onError: (name) => failures.push(name) }) as unknown as {
      mutateAsync: (params: unknown) => Promise<unknown>;
    };
    return mutation.mutateAsync({ username });
  };
  beforeEach(() => {
    failures.length = 0;
    signInAccounts(signedIn('bob'), signedIn('carol'), signedIn('alice'));
  });

  it('stores the account switched to', async () => {
    await switchTo('bob');

    assert.equal(readStored('user').username, 'bob');
    assert.equal(h.session.user, 'bob');
  });

  it('stores nothing, and ends the session, when the user signed out before the answer', async () => {
    h.beforeAnswer['/api/auth/switch'] = signOutInAnotherTab;
    await assert.rejects(switchTo('bob'), SignedOutError);

    assert.deepEqual(readStored('user'), SIGNED_OUT);
    assert.equal((h.queries.get('user') as StoredUser).username, 'alice');
    assert.deepEqual(h.session, { accounts: [] });
    assert.deepEqual(failures, []);
  });

  it('gives way to another account switched to meanwhile', async () => {
    h.beforeAnswer['/api/auth/switch'] = () => {
      storage.set('user', JSON.stringify(signedIn('carol')));
    };
    await assert.rejects(switchTo('bob'), SignedOutError);

    assert.equal(readStored('user').username, 'carol');
    assert.equal(h.session.user, 'carol');
  });
});
