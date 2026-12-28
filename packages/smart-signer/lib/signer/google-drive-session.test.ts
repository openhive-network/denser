import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

/** The app's routes as the test answers them: each request is recorded, `answers` are taken in turn */
const h = {
  requests: [] as { url: string; body: unknown }[],
  answers: [] as { status: number; body?: unknown }[],
  challenges: [] as string[],
  challengeFailure: undefined as Error | undefined,
  login: [] as unknown[],
  loginAnswer: { isLoggedIn: true, username: 'alice' } as { isLoggedIn: boolean; username: string },
  storedUser: { isLoggedIn: true, username: 'alice' },
  signOutEpoch: null as string | null,
  /** Runs while the login's answer is on its way */
  beforeLoginAnswer: () => {},
  /** What was asked of the server session after a late login: 'logout', or the account it switched to */
  takenBack: [] as string[]
};
Object.assign(globalThis, {
  googleDriveSessionHarness: h,
  window: { location: { origin: 'https://blog.example' } },
  fetch: async (url: string, init: { body: string }) => {
    h.requests.push({ url, body: JSON.parse(init.body) });
    const answer = h.answers.shift() ?? { status: 500 };
    return { ok: answer.status === 200, status: answer.status, json: async () => answer.body };
  }
});

// Under node's type stripping the aliases do not resolve, and enums do not load
const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.googleDriveSessionHarness;\n${source}`)}`;
const MODULES: Record<string, string> = {
  '@smart-signer/lib/google-drive-urls': harness(
    'export const GOOGLE_DRIVE_AUTH_PATH = "/api/google-drive/auth";' +
      ' export const GOOGLE_DRIVE_REFRESH_PATH = "/api/google-drive/refresh";' +
      ' export const googleDriveApiUrl = (origin, path) => origin + path;'
  ),
  '@smart-signer/lib/csrf-protection': harness('export const csrfHeaderName = "x-csrf-token";'),
  '@smart-signer/lib/auth/login-challenge': harness(
    'export async function fetchLoginChallenge() { if (h.challengeFailure) throw h.challengeFailure;' +
      ' const challenge = `challenge-${h.challenges.length + 1}`; h.challenges.push(challenge); return challenge; }'
  ),
  '@smart-signer/lib/login-operation': harness(
    'export async function getOperationForLogin(username, keyType, challenge, loginType) {' +
      ' return { username, keyType, challenge, loginType }; }'
  ),
  '@smart-signer/lib/fetch-json': harness(
    'export async function fetchJson(url, init) { h.login.push({ url, body: JSON.parse(init.body) }); h.beforeLoginAnswer(); return h.loginAnswer; }'
  ),
  '@smart-signer/lib/auth/session-requests': harness(
    'export const isSessionMissingAccount = () => false, signOutBackend = async () => { h.takenBack.push("logout"); },' +
      ' switchAccountBackend = async ({ username }) => { h.takenBack.push(username); };'
  ),
  '@smart-signer/lib/auth/late-session': new URL('../auth/late-session.ts', import.meta.url).href,
  '@smart-signer/lib/signer/same-session-check': new URL('./same-session-check.ts', import.meta.url).href,
  '@hive/common-hiveio-packages/sign-out-epoch': harness('export const getSignOutEpoch = () => h.signOutEpoch;'),
  '@ui/lib/logging': harness('export const getLogger = () => ({ error() {} });'),
  '@transaction/lib/chain': harness(
    'export async function getChain() { return { async createTransaction() { const operations = [];' +
      ' const transaction = { signatures: [] }; return { transaction, pushOperation: (op) => operations.push(op),' +
      ' validate() {}, toApi: () => JSON.stringify({ operations, signatures: transaction.signatures }) }; } }; }'
  ),
  '@ui/lib/app-api-path': harness('export const appApiPath = (path) => path;'),
  '@smart-signer/types/common': harness(
    'export const KeyType = { posting: "posting", active: "active" }; export const LoginType = { google: "google" };'
  ),
  '@smart-signer/lib/auth/user-localstore': harness('export const getUser = () => h.storedUser;'),
  '@smart-signer/lib/utils': harness('export const isStorageAvailable = () => true;'),
  '@smart-signer/lib/signer/signed-in-check': new URL('./signed-in-check.ts', import.meta.url).href,
  '@transaction/lib/signed-out': new URL('../../../transaction/lib/signed-out.ts', import.meta.url).href,
  '@smart-signer/lib/signer/google-drive-session-ended': new URL('./google-drive-session-ended.ts', import.meta.url).href,
  '@smart-signer/lib/wrong-safe-storage-password': new URL('../wrong-safe-storage-password.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { exchangeGoogleDriveCode, GoogleDriveTokenRefusedError, refreshGoogleDriveAccessToken, signInAgainWithGoogleDrive } =
  await import('./google-drive-session.ts');
const { GoogleDriveSessionEndedError } = await import('./google-drive-session-ended.ts');
const { SignedOutError } = await import('../../../transaction/lib/signed-out.ts');
const { KeyType } = await import('@smart-signer/types/common');

const TOKENS = { accessToken: 'access', refreshToken: 'refresh' };
const AUTH_URL = 'https://blog.example/api/google-drive/auth';

beforeEach(() => {
  h.requests = [];
  h.answers = [];
  h.challenges = [];
  h.challengeFailure = undefined;
  h.login = [];
  h.loginAnswer = { isLoggedIn: true, username: 'alice' };
  h.storedUser = { isLoggedIn: true, username: 'alice' };
  h.signOutEpoch = null;
  h.beforeLoginAnswer = () => {};
  h.takenBack = [];
});

describe('refreshGoogleDriveAccessToken', () => {
  it('answers the access token of a signed-in session', async () => {
    h.answers = [{ status: 200, body: { accessToken: 'access' } }];
    assert.deepEqual(await refreshGoogleDriveAccessToken('refresh'), { accessToken: 'access' });
    assert.deepEqual(h.requests, [{ url: 'https://blog.example/api/google-drive/refresh', body: { refreshToken: 'refresh' } }]);
  });

  it('tells a refusal for want of a session apart from a failure, and fetches no challenge for it', async () => {
    h.answers = [{ status: 403 }];
    await assert.rejects(refreshGoogleDriveAccessToken('refresh'), GoogleDriveTokenRefusedError);
    h.answers = [{ status: 500 }];
    await assert.rejects(refreshGoogleDriveAccessToken('refresh'), { message: 'Failed to refresh Google Drive access token' });
    assert.deepEqual(h.challenges, []);
  });
});

describe('exchangeGoogleDriveCode', () => {
  it('exchanges the code once when the session is signed in', async () => {
    h.answers = [{ status: 200, body: TOKENS }];
    assert.deepEqual(await exchangeGoogleDriveCode({ code: 'code' }, 'alice', KeyType.posting), TOKENS);
    assert.equal(h.requests.length, 1);
    assert.deepEqual(h.challenges, []);
  });

  it('refused for want of a session, fetches a login challenge and exchanges the same code again', async () => {
    h.answers = [{ status: 403 }, { status: 200, body: TOKENS }];
    const answer = await exchangeGoogleDriveCode({ code: 'code' }, 'alice', KeyType.posting);
    assert.deepEqual(answer, { ...TOKENS, loginChallenge: 'challenge-1' });
    assert.deepEqual(h.requests, [
      { url: AUTH_URL, body: { code: 'code', username: 'alice' } },
      { url: AUTH_URL, body: { code: 'code', username: 'alice' } }
    ]);
  });

  it('asks to sign in again when refused twice, retrying only once', async () => {
    h.answers = [{ status: 403 }, { status: 403 }, { status: 200, body: TOKENS }];
    await assert.rejects(exchangeGoogleDriveCode({ code: 'code' }, 'alice', KeyType.active), (error: unknown) => {
      assert.ok(error instanceof GoogleDriveSessionEndedError);
      assert.equal(error.username, 'alice');
      assert.equal(error.keyType, KeyType.active);
      return true;
    });
    assert.equal(h.requests.length, 2);
  });

  it('asks to sign in again, without a second exchange, when the login challenge does not come', async () => {
    h.answers = [{ status: 403 }, { status: 200, body: TOKENS }];
    h.challengeFailure = new Error('Status: 502');
    await assert.rejects(exchangeGoogleDriveCode({ code: 'code' }, 'alice', KeyType.posting), GoogleDriveSessionEndedError);
    assert.equal(h.requests.length, 1);
  });

  it('asks to sign in again, without a challenge, when the browser is not signed in to the account with Google Drive', async () => {
    h.answers = [{ status: 403 }, { status: 200, body: TOKENS }];
    await assert.rejects(exchangeGoogleDriveCode({ code: 'code' }, 'alice', undefined), GoogleDriveSessionEndedError);
    assert.deepEqual(h.challenges, []);
    assert.equal(h.requests.length, 1);
  });

  it('keeps a failure that is not a refusal', async () => {
    h.answers = [{ status: 500 }];
    await assert.rejects(exchangeGoogleDriveCode({ code: 'code' }, 'alice', KeyType.posting), {
      message: 'Failed to exchange code for tokens'
    });
    assert.deepEqual(h.challenges, []);
  });
});

describe('signInAgainWithGoogleDrive', () => {
  const signer = {
    async signTransaction(transaction: { transaction: { signatures: string[] } }) {
      transaction.transaction.signatures.push('signature');
    }
  };

  it('signs the challenge with the key the browser is signed in with and logs in as a Google Drive sign-in', async () => {
    await signInAgainWithGoogleDrive({ username: 'alice', keyType: KeyType.posting, loginChallenge: 'challenge-1', pack: 1, signer });
    assert.equal(h.login.length, 1);
    const [{ url, body }] = h.login as { url: string; body: Record<string, unknown> }[];
    assert.equal(url, '/api/auth/login');
    assert.deepEqual({ ...body, txJSON: JSON.parse(String(body.txJSON)) }, {
      username: 'alice',
      loginType: 'google',
      keyType: 'posting',
      txJSON: {
        operations: [{ username: 'alice', keyType: 'posting', challenge: 'challenge-1', loginType: 'google' }],
        signatures: ['signature']
      },
      pack: 1,
      signatures: { posting: 'signature', active: '' },
      authenticateOnBackend: true
    });
  });

  for (const [name, storedUser] of [
    ['signed out', { isLoggedIn: false, username: '' }],
    ['switched account', { isLoggedIn: true, username: 'bob' }]
  ] as const) {
    it(`sends no login request for a user who ${name} while the challenge was signed`, async () => {
      const signingOut = {
        async signTransaction(transaction: { transaction: { signatures: string[] } }) {
          await signer.signTransaction(transaction);
          h.storedUser = storedUser;
        }
      };
      await assert.rejects(
        signInAgainWithGoogleDrive({
          username: 'alice',
          keyType: KeyType.posting,
          loginChallenge: 'challenge-1',
          pack: 1,
          signer: signingOut
        }),
        SignedOutError
      );
      assert.deepEqual(h.login, []);
    });
  }

  for (const [name, storedUser, takenBack] of [
    ['ends the session it opened for a user who signed out', { isLoggedIn: false, username: '' }, 'logout'],
    ['has the session act as bob for a user who switched to that account', { isLoggedIn: true, username: 'bob' }, 'bob'],
    ['keeps the newer session of a user who signed in again', { isLoggedIn: true, username: 'alice' }, 'alice']
  ] as const) {
    it(`${name} before the login was answered`, async () => {
      h.beforeLoginAnswer = () => {
        h.signOutEpoch = 'signed out';
        h.storedUser = storedUser;
      };
      await assert.rejects(
        signInAgainWithGoogleDrive({ username: 'alice', keyType: KeyType.posting, loginChallenge: 'challenge-1', pack: 1, signer }),
        SignedOutError
      );
      assert.deepEqual(h.takenBack, [takenBack]);
    });
  }

  it('rejects a session made for another account', async () => {
    h.loginAnswer = { isLoggedIn: true, username: 'bob' };
    await assert.rejects(
      signInAgainWithGoogleDrive({ username: 'alice', keyType: KeyType.posting, loginChallenge: 'challenge-1', pack: 1, signer }),
      /signed in bob instead of alice/
    );
  });
});
