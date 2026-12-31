import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const FORBIDDEN = 403;

/** What the signer meets outside itself, as each test sets it, and `events`: what it did, in order */
const h = {
  events: [] as string[],
  storedUser: {} as Record<string, unknown>,
  walletKeys: {} as Record<string, string>,
  onFileRead: (): void | Promise<void> => {},
  /** The Drive request reading the file to check the password at the prompt */
  onPasswordCheck: async (): Promise<void> => {},
  /** The user at the password prompt; `check` is the prompt's check of the password */
  passwordTyped: async (_check: () => Promise<string | null>): Promise<void> => {},
  /** Google's answer to a request for consent: an authorization code, or the `error_callback` type */
  consent: async (): Promise<{ code: string } | { type: string }> => ({ code: 'code' }),
  usesRedirect: false,
  /** The app's token routes: the tokens, or the status of a refusal */
  refresh: async (): Promise<Record<string, string> | number> => ({ accessToken: 'access' }),
  exchange: async (): Promise<Record<string, string> | number> => ({ accessToken: 'access', refreshToken: 'exchanged' }),
  verifyAuthority: async () => {},
  signDigest: async () => 'signature',
  dialogClosed: async () => {}
};
const storage = new Map<string, string>();

async function answerTokenRoute(path: string) {
  h.events.push(path);
  const body = await (path === 'refresh' ? h.refresh() : h.exchange());
  return typeof body === 'number' ? { ok: false, status: body } : { ok: true, status: 200, json: async () => body };
}

Object.assign(globalThis, {
  driveSignerHarness: h,
  window: globalThis,
  location: { origin: 'https://blog.example', href: 'https://blog.example/' },
  fetch: answerTokenRoute,
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  google: {
    accounts: {
      oauth2: {
        initCodeClient: (config: {
          callback: (response: { code: string }) => void;
          error_callback?: (error: { type: string }) => void;
        }) => ({
          requestCode: async () => {
            h.events.push('consent');
            const answer = await h.consent();
            if ('code' in answer) config.callback(answer);
            else config.error_callback?.(answer);
          }
        })
      }
    }
  }
});

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.driveSignerHarness;\n${source}`)}`;
const file = (path: string) => new URL(path, import.meta.url).href;
// Under node's type stripping the aliases do not resolve, and enums and type-only names do not load
const MODULES: Record<string, string> = {
  '@smart-signer/lib/signer/zod-jitless': harness(''),
  '@smart-signer/lib/signer/signer': harness(
    'export let SignChallenge, SignerOptions, SignTransaction; export class Signer { constructor(options, pack) {' +
      ' this.username = options.username; this.keyType = options.keyType; this.pack = pack; } }'
  ),
  '@hiveio/wax': harness('export let THiveRoles; export const TTransactionPackType = { HF_26: 1 };'),
  '@hive/ui/config/site': harness(
    'export const siteConfig = { googleDrive: { clientId: "id", scopes: "", walletFileName: "wallet" } };'
  ),
  '@hive/ui/lib/browser-detect': harness('export const hasOAuthPopupIssues = () => h.usesRedirect;'),
  '@hive/ui/lib/logging': harness(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop, debug: noop });'
  ),
  '@hive/ui/lib/session-time-choice': harness('export const getSessionTime = () => 900;'),
  '@transaction/lib/chain': harness(
    'export const getChain = async () => ({ createTransactionFromProto: () => { const signatures = [];' +
      ' return { sigDigest: "digest", transaction: { operations: [], signatures }, addSignature: (s) => signatures.push(s) }; },' +
      ' createTransaction: async () => { const signatures = []; return { sigDigest: "login", transaction: { signatures },' +
      ' pushOperation() {}, validate() {}, addSignature: (s) => signatures.push(s), toApi: () => "{}" }; } });'
  ),
  '@smart-signer/lib/signer/verify-authority': harness('export const verifyAuthorityOrThrow = () => h.verifyAuthority();'),
  // As wax opens a wallet: a token for the existence check, the password, then a token for each file read
  '@hiveio/wax-signers-external': harness(
    'export let IExternalWallet; export class WaxExternalSignatureProviderError extends Error {' +
      ' constructor(message, cause, code) { super(message, { cause }); this.code = code; } }' +
      ' export async function createExternalWallet(_chain, getToken, getPassword) { let missing = false;' +
      ' try { await getToken(); } catch { missing = true; } await getPassword(missing);' +
      ' return { async enumStoredAccounts() { await getToken(); await h.onPasswordCheck(); return ["alice"]; },' +
      ' async reloadStorageFile() { await getToken(); await h.onFileRead(); const roleDefinitions = {};' +
      ' for (const [role, privateKey] of Object.entries(h.walletKeys)) roleDefinitions[role] = { privateKey };' +
      ' return { hive: { accounts: { alice: { roleDefinitions } } } }; }, async close() { h.events.push("close"); } }; }'
  ),
  '@smart-signer/components/password-form': harness(
    'export const PasswordFormMode = { HBAUTH: 1 }; export let PasswordFormOptions;'
  ),
  '@smart-signer/components/password-dialog': harness(
    'export const PasswordDialogModalPromise = async ({ passwordFormOptions }) => { h.events.push("password");' +
      ' await h.passwordTyped(() => passwordFormOptions.validatePassword("password")); return { password: "password" }; };'
  ),
  '@smart-signer/components/google-drive-error-dialog': harness(
    'export const GoogleDriveErrorDialogPromise = async ({ errorType }) => {' +
      ' h.events.push(`dialog ${errorType}`); await h.dialogClosed(); };'
  ),
  '@smart-signer/lib/signer/operation-summary': harness(
    'export let OperationSummary; export const summarizeOperations = () => ({});'
  ),
  '@smart-signer/lib/google-identity-script': harness('export const loadGoogleIdentityServices = async () => {};'),
  '@smart-signer/lib/google-drive-urls': harness(
    'export const googleDriveCallbackUri = () => ""; export const googleDriveApiUrl = (_origin, path) => path;' +
      ' export const GOOGLE_DRIVE_AUTH_PATH = "auth"; export const GOOGLE_DRIVE_REFRESH_PATH = "refresh";'
  ),
  '@smart-signer/lib/google-oauth-constants': harness(
    ['CODE', 'ERROR', 'USERNAME', 'KEYTYPE', 'NONCE']
      .map((name) => `export const GOOGLE_OAUTH_${name}_KEY = "${name}";`)
      .join('') +
      ' export const encodeUrlSafeBase64 = String, generateOAuthNonce = String, setOAuthDataWithTimestamp = String,' +
      ' clearOAuthData = String;'
  ),
  '@smart-signer/lib/ephemeral-beekeeper': harness(
    'export const warmEphemeralBeekeeper = () => {}; export const signDigestWithWif = () => h.signDigest();'
  ),
  '@smart-signer/types/common': harness(
    'export const KeyType = { posting: "posting", active: "active" }; export const LoginType = { google: "google" };' +
      ' export let User;'
  ),
  '@smart-signer/lib/auth/user-localstore': harness('export const getUser = () => h.storedUser;'),
  '@smart-signer/lib/utils': harness('export const isStorageAvailable = () => true;'),
  '@smart-signer/lib/csrf-protection': harness('export const csrfHeaderName = "x-csrf-token";'),
  '@smart-signer/lib/auth/login-challenge': harness('export const fetchLoginChallenge = async () => "challenge";'),
  '@smart-signer/lib/login-operation': harness('export const getOperationForLogin = async () => ({});'),
  '@smart-signer/lib/fetch-json': harness(
    'export const fetchJson = async () => { h.events.push("login"); return { isLoggedIn: true, username: "alice" }; };'
  ),
  '@smart-signer/lib/auth/session-requests': harness(
    'export let isSessionMissingAccount, switchAccountBackend; export const signOutBackend = async () => { h.events.push("logout"); };'
  ),
  '@smart-signer/lib/auth/late-session': file('../auth/late-session.ts'),
  '@hive/common-hiveio-packages/sign-out-epoch': harness('export const getSignOutEpoch = () => null;'),
  '@ui/lib/logging': harness('export const getLogger = () => ({ error() {} });'),
  '@ui/lib/app-api-path': harness('export const appApiPath = (path) => path;'),
  '@ui/lib/user-cancelled': file('../../../ui/lib/user-cancelled.ts'),
  '@transaction/lib/signed-out': file('../../../transaction/lib/signed-out.ts'),
  '@smart-signer/lib/auth-failure': file('../auth-failure.ts'),
  '@smart-signer/lib/saved-login-name': file('../saved-login-name.ts'),
  '@smart-signer/lib/wrong-safe-storage-password': file('../wrong-safe-storage-password.ts')
};
const SIGNER_MODULES = '@smart-signer/lib/signer/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    if (specifier.startsWith(SIGNER_MODULES)) {
      return { url: file(`./${specifier.slice(SIGNER_MODULES.length)}.ts`), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});

const { SignerGoogleDrive } = await import('./signer-google-drive.ts');
const { forgetAllTabCredentials, forgetTabCredentials, getDriveKey } = await import('./tab-credentials.ts');
const { sameSessionCheck } = await import('./same-session-check.ts');
const { findAuthFailureKey } = await import('../auth-failure.ts');
const { isUserCancelled } = await import('../../../ui/lib/user-cancelled.ts');
const { WaxExternalSignatureProviderError } = await import('@hiveio/wax-signers-external');
const { SignedOutError } = await import('../../../transaction/lib/signed-out.ts');

const REFRESH_TOKEN_KEY = 'google_refresh_token.alice';
const ALICE = { isLoggedIn: true, username: 'alice', loginType: 'google', keyType: 'posting', authenticateOnBackend: true };
const SIGNED_OUT = { isLoggedIn: false, username: '' };

/** What a sign-out does to the browser: the tab's keys, the stored user and the credentials go */
function signOut() {
  forgetAllTabCredentials();
  h.storedUser = SIGNED_OUT;
  storage.clear();
}

/** An awaited step answering `result`, with `meanwhile` happening before it does */
const during = <T>(meanwhile: () => void, result: T) => async (): Promise<T> => {
  await Promise.resolve();
  meanwhile();
  return result;
};

const createSigner = () => new SignerGoogleDrive({ username: 'alice', keyType: 'posting' } as never);
const signTransaction = (signer: InstanceType<typeof SignerGoogleDrive>, requiredKeyType = 'posting') =>
  signer.signTransaction({ transaction: {}, requiredKeyType } as never);
const countEvents = (event: string) => h.events.filter((name) => name === event).length;

beforeEach(() => {
  h.events = [];
  h.storedUser = ALICE;
  h.walletKeys = { posting: 'posting-wif' };
  h.onFileRead = () => {};
  h.onPasswordCheck = async () => {};
  h.passwordTyped = async () => {};
  h.consent = async () => ({ code: 'code' });
  h.usesRedirect = false;
  h.refresh = async () => ({ accessToken: 'access' });
  h.exchange = async () => ({ accessToken: 'access', refreshToken: 'exchanged' });
  h.verifyAuthority = async () => {};
  h.signDigest = async () => 'signature';
  h.dialogClosed = async () => {};
  storage.clear();
  storage.set(REFRESH_TOKEN_KEY, 'refresh-token');
});
afterEach(() => forgetAllTabCredentials());

describe('the key read from the Google Drive wallet', () => {
  it('signs the next operation without another password', async () => {
    const signer = createSigner();
    await signTransaction(signer);
    await signTransaction(signer);

    assert.equal(countEvents('password'), 1);
    assert.equal(getDriveKey('alice', 'posting'), 'posting-wif');
  });

  for (const [name, leave] of [
    ['signed out', signOut],
    ['switched account', () => forgetTabCredentials('alice')]
  ] as const) {
    it(`is not kept when the user ${name} while the node was asked for the account`, async () => {
      h.verifyAuthority = during(leave, undefined);
      assert.equal(await signTransaction(createSigner()), 'signature');
      assert.equal(getDriveKey('alice', 'posting'), null);

      h.storedUser = ALICE;
      storage.set(REFRESH_TOKEN_KEY, 'refresh-token');
      h.verifyAuthority = async () => {};
      await signTransaction(createSigner());
      assert.equal(countEvents('password'), 2);
    });
  }

  it('is kept by a sign-in, which signs before the user is stored', async () => {
    h.storedUser = SIGNED_OUT;
    storage.clear();
    await signTransaction(createSigner());

    assert.equal(getDriveKey('alice', 'posting'), 'posting-wif');
    assert.equal(storage.get(REFRESH_TOKEN_KEY), 'exchanged');
    assert.equal(countEvents('consent'), 1);
  });
});

describe('a challenge signed with the Google Drive wallet', () => {
  const switchAccount = () => {
    forgetTabCredentials('alice');
    h.storedUser = { ...ALICE, username: 'bob' };
  };
  const signLeavingWhile = {
    'the challenge was hashed': (leave: () => void) => {
      const signing = createSigner().signChallenge({ message: 'image' });
      leave();
      return signing;
    },
    'the access token was refreshed': (leave: () => void) => {
      h.refresh = during(leave, { accessToken: 'access' });
      return createSigner().signChallenge({ message: 'image' });
    }
  };
  for (const [name, leave] of [
    ['signed out', signOut],
    ['switched account', switchAccount]
  ] as const) {
    for (const [step, sign] of Object.entries(signLeavingWhile)) {
      it(`asks for no password and keeps no key once the user ${name} while ${step}`, async () => {
        await assert.rejects(sign(leave), SignedOutError);

        // At most the refresh under way as the user left
        assert.deepEqual(h.events, step === 'the challenge was hashed' ? [] : ['refresh']);
        assert.equal(getDriveKey('alice', 'posting'), null);
      });
    }
  }

  it('is signed after a new Google consent when the refresh token was refused', async () => {
    h.refresh = async () => FORBIDDEN;
    const requireSession = sameSessionCheck('alice');
    assert.equal(await createSigner().signChallenge({ message: 'image' }), 'signature');

    // What the uploads check before they send: the signer dropped its credentials, but nobody signed out
    assert.doesNotThrow(requireSession);
    assert.equal(countEvents('consent'), 1);
    assert.equal(countEvents('password'), 1);
  });
});

describe('a Google Drive wallet read', () => {
  it('closes the wallet before the missing-key dialog, holding no access token while it is open', async () => {
    const signer = createSigner();
    let tokenDuringDialog: unknown = 'dialog not shown';
    h.dialogClosed = async () => {
      tokenDuringDialog = Reflect.get(signer, '_accessToken');
    };
    await assert.rejects(signTransaction(signer, 'active'), { name: 'GoogleDriveSignInCancelledError' });

    assert.deepEqual(h.events, ['refresh', 'password', 'close', 'dialog key_not_found']);
    assert.equal(tokenDuringDialog, undefined);
  });

  it('drops the access token, and gets the next one with the stored refresh token', async () => {
    const signer = createSigner();
    await signer.signChallenge({ message: 'image' });
    assert.equal(Reflect.get(signer, '_accessToken'), undefined);

    forgetTabCredentials('alice');
    assert.equal(await signer.signChallenge({ message: 'image' }), 'signature');
    assert.equal(countEvents('refresh'), 2);
    assert.equal(countEvents('consent'), 0);
  });

  it('shares the access token with a read that overlaps it, and drops it after the last', async () => {
    const signer = createSigner();
    h.walletKeys = { posting: 'posting-wif', active: 'active-wif' };
    let overlapping: Promise<string> | undefined;
    // The second read waits at its password prompt from before the first one ends until after it
    h.onFileRead = () => {
      if (overlapping) return;
      return new Promise((secondIsAsked) => {
        h.passwordTyped = async () => {
          secondIsAsked();
          await first;
        };
        overlapping = signTransaction(signer, 'active');
      });
    };
    const first = signTransaction(signer);
    await first;
    await overlapping;

    assert.equal(countEvents('close'), 2);
    assert.equal(countEvents('refresh'), 1);
    assert.equal(Reflect.get(signer, '_accessToken'), undefined);
  });

  it('leaves no refresh token when the user signed out while the refresh was out', async () => {
    h.refresh = during(signOut, { accessToken: 'access' });
    await signTransaction(createSigner());

    assert.equal(storage.has(REFRESH_TOKEN_KEY), false);
  });

  it('does not ask a user who signed out for consent when the refresh is then refused', async () => {
    h.refresh = during(signOut, FORBIDDEN);
    await assert.rejects(signTransaction(createSigner()), SignedOutError);

    assert.deepEqual(h.events, ['refresh']);
  });

  it('stores no refresh token of a code exchange the user signed out during', async () => {
    storage.clear();
    h.exchange = during(signOut, { accessToken: 'access', refreshToken: 'exchanged' });
    await signTransaction(createSigner());

    assert.equal(storage.has(REFRESH_TOKEN_KEY), false);
  });
});

describe('signing in again', () => {
  beforeEach(() => {
    // The server session ended: the refresh is refused, and the exchange until a challenge was fetched
    h.refresh = async () => FORBIDDEN;
    let exchanges = 0;
    h.exchange = async () => {
      exchanges += 1;
      return exchanges === 1 ? FORBIDDEN : { accessToken: 'access', refreshToken: 'exchanged' };
    };
  });

  it('makes the server session again and keeps the new refresh token', async () => {
    await signTransaction(createSigner());

    assert.equal(countEvents('login'), 1);
    assert.equal(storage.get(REFRESH_TOKEN_KEY), 'exchanged');
  });

  const signOutWhile = {
    'the wallet file was read': () => {
      h.onFileRead = signOut;
    },
    'the login challenge was signed': () => {
      h.signDigest = during(signOut, 'signature');
    }
  };
  for (const [step, arrange] of Object.entries(signOutWhile)) {
    for (const [start, refreshToken] of [['after a refused refresh', true], ['without a refresh token', false]] as const) {
      it(`${start}, sends no login and asks nothing more once the user signed out while ${step}`, async () => {
        if (!refreshToken) storage.clear();
        arrange();
        await assert.rejects(signTransaction(createSigner()), SignedOutError);

        assert.equal(countEvents('login'), 0);
        assert.equal(countEvents('consent'), 1);
        assert.equal(countEvents('password'), 1);
        assert.equal(getDriveKey('alice', 'posting'), null);
      });
    }
  }
});

describe("Google's consent window", () => {
  beforeEach(() => storage.clear());

  const failures = {
    popup_closed: (error: unknown) => isUserCancelled(error) && !(error instanceof Error && error.name === 'GoogleDriveSignInCancelledError'),
    popup_failed_to_open: (error: unknown) =>
      !isUserCancelled(error) && findAuthFailureKey(error) === 'google_drive_error.popup_blocked'
  };
  for (const [type, isExpected] of Object.entries(failures)) {
    it(`ends the operation once on ${type}, and the next one on the same signer asks again`, async () => {
      const signer = createSigner();
      h.consent = async () => ({ type });
      await assert.rejects(signer.signChallenge({ message: 'image' }), isExpected);
      assert.deepEqual(h.events, ['consent']);

      h.consent = async () => ({ code: 'code' });
      assert.equal(await signer.signChallenge({ message: 'image' }), 'signature');
      assert.equal(countEvents('consent'), 2);
    });

    it(`ends the operation once on ${type} of the sign-in a password check started`, async () => {
      h.refresh = async () => (countEvents('refresh') === 1 ? { accessToken: 'stale' } : FORBIDDEN);
      storage.set(REFRESH_TOKEN_KEY, 'refresh-token');
      h.onPasswordCheck = async () => {
        throw new Error('Google Drive API error: 401');
      };
      h.passwordTyped = async (check) => {
        assert.equal(await check(), null);
      };
      h.consent = async () => ({ type });
      await assert.rejects(signTransaction(createSigner()), isExpected);

      assert.equal(countEvents('consent'), 1);
      assert.equal(countEvents('password'), 1);
    });
  }
});

describe('the check of the password at the prompt', () => {
  const EXPIRED = new Error('Google Drive API error: 401');
  /** A step that waits, telling once it is reached, until released */
  function heldStep() {
    let reach = () => {};
    let release = () => {};
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    return { reached, release, wait: () => (reach(), released) };
  }
  /** Signs, cancelling the prompt once the check reached `step`, which then goes on; resolves as the check ended */
  async function cancelDuring(step: ReturnType<typeof heldStep>) {
    let checking: Promise<string | null> | undefined;
    h.passwordTyped = async (check) => {
      checking = check();
      await step.reached;
      throw 'rejected';
    };
    await assert.rejects(signTransaction(createSigner()), isUserCancelled);
    const eventsAtCancel = [...h.events];
    step.release();
    await checking;
    return eventsAtCancel;
  }

  for (const [flow, usesRedirect] of [['popup', false], ['redirect', true]] as const) {
    for (const [start, refreshToken] of [['with', true], ['without', false]] as const) {
      it(`asks Google for nothing (${flow}, ${start} a refresh token) once cancelled during its file request`, async () => {
        if (!refreshToken) storage.clear();
        const fileRequest = heldStep();
        h.onPasswordCheck = async () => {
          // The first token came with consent; only a second one may take the redirect
          h.usesRedirect = usesRedirect;
          await fileRequest.wait();
          throw EXPIRED;
        };
        const eventsAtCancel = await cancelDuring(fileRequest);

        assert.deepEqual(h.events.filter((event) => event !== 'close'), eventsAtCancel);
      });
    }

    it(`asks for no consent (${flow}) once cancelled while it refreshes an expired token`, async () => {
      const refresh = heldStep();
      h.usesRedirect = usesRedirect;
      h.refresh = async () => {
        if (countEvents('refresh') === 1) return { accessToken: 'stale' };
        await refresh.wait();
        return FORBIDDEN;
      };
      h.onPasswordCheck = async () => {
        throw EXPIRED;
      };
      await cancelDuring(refresh);

      assert.equal(countEvents('refresh'), 2);
      assert.equal(countEvents('consent'), 0);
    });
  }

  it('exchanges no code of a Google window left open by the cancelled prompt', async () => {
    const consent = heldStep();
    h.refresh = async () => (countEvents('refresh') === 1 ? { accessToken: 'stale' } : FORBIDDEN);
    h.consent = async () => {
      await consent.wait();
      return { code: 'code' };
    };
    h.onPasswordCheck = async () => {
      throw EXPIRED;
    };
    await cancelDuring(consent);

    assert.equal(countEvents('consent'), 1);
    assert.equal(countEvents('auth'), 0);
  });

  it('keeps the prompt open for a wrong password', async () => {
    const answers: (string | null)[] = [];
    h.onPasswordCheck = async () => {
      if (answers.length === 0) throw new WaxExternalSignatureProviderError('Failed to decrypt', undefined, 'DECRYPTION_FAILED');
    };
    h.passwordTyped = async (check) => {
      answers.push(await check());
      answers.push(await check());
    };
    assert.equal(await signTransaction(createSigner()), 'signature');

    assert.deepEqual(answers, ['google_drive_error.wrong_password', null]);
    assert.equal(countEvents('refresh'), 1);
  });

  it('signs in to Google again once when the session expired, without another prompt', async () => {
    let checks = 0;
    h.refresh = async () => (countEvents('refresh') === 1 ? { accessToken: 'stale' } : FORBIDDEN);
    h.onPasswordCheck = async () => {
      checks += 1;
      if (checks === 1) throw EXPIRED;
    };
    h.passwordTyped = async (check) => {
      assert.equal(await check(), null);
    };
    assert.equal(await signTransaction(createSigner()), 'signature');

    assert.equal(checks, 2);
    assert.equal(countEvents('consent'), 1);
    assert.equal(countEvents('password'), 1);
  });

  it('leaves the token to an overlapping read when another one is cancelled', async () => {
    const signer = createSigner();
    h.walletKeys = { posting: 'posting-wif', active: 'active-wif' };
    const fileRead = heldStep();
    h.onFileRead = fileRead.wait;
    const reading = signTransaction(signer);
    await fileRead.reached;

    h.passwordTyped = async () => {
      throw 'rejected';
    };
    await assert.rejects(signTransaction(signer, 'active'), isUserCancelled);
    h.passwordTyped = async () => {};
    const overlapping = signTransaction(signer, 'active');
    fileRead.release();

    assert.deepEqual(await Promise.all([reading, overlapping]), ['signature', 'signature']);
    assert.equal(countEvents('refresh'), 1);
    assert.equal(countEvents('consent'), 0);
  });
});
