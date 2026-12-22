import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { IncomingHttpHeaders } from 'http';
import { sealData } from 'iron-session';
import type { User } from '@smart-signer/types/common';
import type { IGoogleDriveTokenRequest } from './google-drive-token-request.ts';

// Under node's type stripping the `@smart-signer/` and `@ui/` aliases do not resolve
const LOGGER = 'export const getLogger = () => ({ error() {}, info() {}, debug() {} });';
const MODULES: Record<string, string> = {
  '@ui/lib/logging': `data:text/javascript,${encodeURIComponent(LOGGER)}`,
  '@smart-signer/lib/session': `data:text/javascript,${encodeURIComponent('export const cookieNamePrefix = "blog_";')}`,
  '@smart-signer/lib/set-cookie': new URL('./set-cookie.ts', import.meta.url).href,
  '@smart-signer/lib/csrf-protection': new URL('./csrf-protection.ts', import.meta.url).href,
  '@smart-signer/lib/same-origin-request': new URL('./same-origin-request.ts', import.meta.url).href,
  '@smart-signer/lib/api-handlers/auth/challenge': new URL('./api-handlers/auth/challenge.ts', import.meta.url).href,
  '@ui/lib/account-name-rules': new URL('../../ui/lib/account-name-rules.ts', import.meta.url).href,
  '@ui/config/public-vars': `data:text/javascript,${encodeURIComponent('export const configuredSiteDomain = "https://denser.example.org/";')}`
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const {
  answerGoogleDriveRefresh,
  googleDriveCodeExchangeRefusal,
  googleDriveRefreshRefusal,
  googleDriveTokensAfterExchange,
  MAX_GOOGLE_DRIVE_TOKEN_ACCOUNTS
} = await import('./google-drive-token-request.ts');
const { LOGIN_CHALLENGE_COOKIE } = await import('./api-handlers/auth/challenge.ts');

const SAME_ORIGIN: IncomingHttpHeaders = {
  host: 'denser.example.org',
  'sec-fetch-site': 'same-origin',
  'x-csrf-token': '1'
};

// Value of LoginType.google: the enums cannot load under type stripping
const SIGNED_IN = { isLoggedIn: true, username: 'alice', loginType: 'google' } as User;

/** The session's record of a code exchange that got the refresh token `refresh` for alice */
const ALICE_REFRESH = googleDriveTokensAfterExchange(undefined, { code: 'code', username: 'alice' }, 'refresh');

function request(overrides: Partial<IGoogleDriveTokenRequest> = {}): IGoogleDriveTokenRequest {
  return { headers: SAME_ORIGIN, cookies: {}, user: SIGNED_IN, googleDriveTokens: ALICE_REFRESH, ...overrides };
}

function googleStub(accessToken = 'access') {
  const calls: string[] = [];
  const refresh = async (refreshToken: string) => {
    calls.push(refreshToken);
    return accessToken;
  };
  return { calls, refresh };
}

const PASSWORD = 'drive-token-test-cookie-password-not-a-secret';
process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD = PASSWORD;

/** The challenge cookie of a sign-in in progress: a challenge this deployment sealed a moment ago */
const SIGNING_IN_COOKIES = {
  [LOGIN_CHALLENGE_COOKIE]: await sealData(
    { challenge: `https://denser.example.org#${crypto.randomUUID()}`, issuedAt: Date.now() },
    { password: PASSWORD, ttl: 600 }
  )
};

for (const [name, refusal] of [
  ['googleDriveCodeExchangeRefusal', googleDriveCodeExchangeRefusal],
  ['googleDriveRefreshRefusal', googleDriveRefreshRefusal]
] as const) {
  describe(name, () => {
    it('accepts a same-origin request with the CSRF header and a signed-in session', async () => {
      assert.equal(await refusal(request()), undefined);
      const byOrigin = { host: 'denser.example.org', origin: 'https://denser.example.org', 'x-csrf-token': '1' };
      assert.equal(await refusal(request({ headers: byOrigin })), undefined);
    });

    it('refuses a request without the CSRF header', async () => {
      const { 'x-csrf-token': _header, ...headers } = SAME_ORIGIN;
      assert.match(await refusal(request({ headers })) ?? '', /x-csrf-token/);
    });

    it('refuses a cross-origin request, even with a session', async () => {
      const crossSite = { ...SAME_ORIGIN, 'sec-fetch-site': 'cross-site' };
      assert.equal(await refusal(request({ headers: crossSite })), 'Cross-origin request');
      const { 'sec-fetch-site': _site, ...withoutFetchSite } = SAME_ORIGIN;
      const foreign = { ...withoutFetchSite, origin: 'https://evil.example' };
      assert.equal(await refusal(request({ headers: foreign })), 'Cross-origin request');
      assert.equal(await refusal(request({ headers: withoutFetchSite })), 'Cross-origin request');
    });

    it('refuses a request with neither a signed-in session nor a login challenge', async () => {
      assert.equal(await refusal(request({ user: undefined })), 'No signed-in session');
      const signedOut = { ...SIGNED_IN, isLoggedIn: false };
      assert.equal(await refusal(request({ user: signedOut })), 'No signed-in session');
      const otherCookie = { blog_session: 'sealed' };
      assert.equal(await refusal(request({ user: undefined, cookies: otherCookie })), 'No signed-in session');
    });
  });
}

describe('googleDriveCodeExchangeRefusal', () => {
  it('accepts a sign-in in progress, which has the login challenge cookie but no session yet', async () => {
    assert.equal(await googleDriveCodeExchangeRefusal(request({ user: undefined, cookies: SIGNING_IN_COOKIES })), undefined);
  });

  it('refuses a challenge cookie this deployment did not seal', async () => {
    for (const value of [crypto.randomUUID(), `https://denser.example.org#${crypto.randomUUID()}`, 'made-up']) {
      const madeUp = request({ user: undefined, cookies: { [LOGIN_CHALLENGE_COOKIE]: value } });
      assert.equal(await googleDriveCodeExchangeRefusal(madeUp), 'No signed-in session');
    }
  });
});

describe('googleDriveRefreshRefusal', () => {
  it('refuses a request with the login challenge cookie but no signed-in session', () => {
    const signingIn = request({ user: undefined, cookies: SIGNING_IN_COOKIES });
    assert.equal(googleDriveRefreshRefusal(signingIn), 'No signed-in session');
    const signedOut = request({ user: { ...SIGNED_IN, isLoggedIn: false }, cookies: SIGNING_IN_COOKIES });
    assert.equal(googleDriveRefreshRefusal(signedOut), 'No signed-in session');
  });
});

describe('answerGoogleDriveRefresh', () => {
  it('answers an accepted request with the access token Google gives for its refresh token', async () => {
    const google = googleStub('fresh-access');
    const answer = await answerGoogleDriveRefresh(request(), { refreshToken: 'refresh' }, google.refresh);
    assert.deepEqual(answer, { status: 200, body: { accessToken: 'fresh-access' } });
    assert.deepEqual(google.calls, ['refresh']);
  });

  it('answers 403 without calling Google to a cross-origin request', async () => {
    const google = googleStub();
    const headers = { host: 'denser.example.org', origin: 'https://evil.example', 'x-csrf-token': '1' };
    const answer = await answerGoogleDriveRefresh(request({ headers }), { refreshToken: 'refresh' }, google.refresh);
    assert.equal(answer.status, 403);
    assert.equal(answer.body.accessToken, undefined);
    assert.deepEqual(google.calls, []);
  });

  it('answers 403 without calling Google to a request without a session', async () => {
    const google = googleStub();
    const answer = await answerGoogleDriveRefresh(request({ user: undefined }), { refreshToken: 'refresh' }, google.refresh);
    assert.equal(answer.status, 403);
    assert.deepEqual(google.calls, []);
  });

  it('answers 403 without calling Google to a scripted request with the CSRF and same-origin headers and the login challenge', async () => {
    const google = googleStub();
    const scripted = request({ user: undefined, cookies: SIGNING_IN_COOKIES });
    const answer = await answerGoogleDriveRefresh(scripted, { refreshToken: 'copied' }, google.refresh);
    assert.deepEqual(answer, { status: 403, body: { error: 'Forbidden' } });
    assert.deepEqual(google.calls, []);
  });

  it('answers 403 without calling Google for a refresh token no code exchange of the session got', async () => {
    const google = googleStub();
    const answer = await answerGoogleDriveRefresh(request(), { refreshToken: 'copied' }, google.refresh);
    assert.deepEqual(answer, { status: 403, body: { error: 'Forbidden' } });
    for (const googleDriveTokens of [undefined, []]) {
      assert.equal((await answerGoogleDriveRefresh(request({ googleDriveTokens }), { refreshToken: 'refresh' }, google.refresh)).status, 403);
    }
    assert.deepEqual(google.calls, []);
  });

  it("answers 403 without calling Google for a refresh token the session got for another account than its user's", async () => {
    const google = googleStub();
    const bobs = googleDriveTokensAfterExchange(undefined, { username: 'bob' }, 'bob-refresh');
    const answer = await answerGoogleDriveRefresh(request({ googleDriveTokens: bobs }), { refreshToken: 'bob-refresh' }, google.refresh);
    assert.equal(answer.status, 403);
    const asBob = request({ user: { ...SIGNED_IN, username: 'bob' }, googleDriveTokens: [...(ALICE_REFRESH ?? []), ...(bobs ?? [])] });
    assert.equal((await answerGoogleDriveRefresh(asBob, { refreshToken: 'refresh' }, google.refresh)).status, 403);
    assert.deepEqual(google.calls, []);
    assert.equal((await answerGoogleDriveRefresh(asBob, { refreshToken: 'bob-refresh' }, google.refresh)).status, 200);
    assert.deepEqual(google.calls, ['bob-refresh']);
  });

  it('answers 400 without calling Google to an accepted request without a refresh token', async () => {
    for (const body of [{}, { refreshToken: '' }, { refreshToken: 42 }, null, 'refresh']) {
      const google = googleStub();
      const answer = await answerGoogleDriveRefresh(request(), body, google.refresh);
      assert.equal(answer.status, 400);
      assert.deepEqual(google.calls, []);
    }
  });

  it('answers 500 with no Google error text when the refresh fails', async () => {
    const failing = async () => {
      throw new Error('invalid_grant: Token has been expired or revoked.');
    };
    const answer = await answerGoogleDriveRefresh(request(), { refreshToken: 'refresh' }, failing);
    assert.deepEqual(answer, { status: 500, body: { error: 'Internal server error' } });
  });
});

describe('googleDriveTokensAfterExchange', () => {
  const refreshes = (bindings: IGoogleDriveTokenRequest['googleDriveTokens'], username: string, refreshToken: string) =>
    answerGoogleDriveRefresh(
      request({ user: { ...SIGNED_IN, username }, googleDriveTokens: bindings }),
      { refreshToken },
      googleStub().refresh
    ).then(({ status }) => status === 200);

  it('records the refresh token for the account the exchange names, by its hash alone', () => {
    const bindings = googleDriveTokensAfterExchange(undefined, { code: 'code', username: 'alice' }, 'refresh-secret');
    assert.equal(bindings?.length, 1);
    assert.equal(bindings?.[0].account, 'alice');
    assert.ok(!JSON.stringify(bindings).includes('refresh-secret'));
  });

  it("replaces an account's earlier token and keeps the other accounts'", async () => {
    const first = googleDriveTokensAfterExchange(undefined, { username: 'alice' }, 'alice-1');
    const withBob = googleDriveTokensAfterExchange(first, { username: 'bob' }, 'bob-1');
    const again = googleDriveTokensAfterExchange(withBob, { username: 'alice' }, 'alice-2');
    assert.deepEqual(again?.map(({ account }) => account), ['bob', 'alice']);
    assert.equal(await refreshes(again, 'alice', 'alice-1'), false);
    assert.equal(await refreshes(again, 'alice', 'alice-2'), true);
    assert.equal(await refreshes(again, 'bob', 'bob-1'), true);
  });

  it(`keeps the tokens of at most ${MAX_GOOGLE_DRIVE_TOKEN_ACCOUNTS} accounts, dropping the oldest`, async () => {
    let bindings: IGoogleDriveTokenRequest['googleDriveTokens'];
    const accounts = ['alice', 'bob', 'carol', 'dave', 'erin'];
    for (const account of accounts) bindings = googleDriveTokensAfterExchange(bindings, { username: account }, `${account}-refresh`);
    assert.equal(bindings?.length, MAX_GOOGLE_DRIVE_TOKEN_ACCOUNTS);
    assert.equal(await refreshes(bindings, 'alice', 'alice-refresh'), false);
    assert.equal(await refreshes(bindings, 'erin', 'erin-refresh'), true);
  });

  it('leaves the session as it is without a refresh token or a valid account name', () => {
    for (const [body, refreshToken] of [
      [{ username: 'alice' }, undefined],
      [{ username: 'alice' }, null],
      [{ username: 'alice' }, ''],
      [{}, 'refresh'],
      [{ username: 42 }, 'refresh'],
      [{ username: 'Not An Account' }, 'refresh'],
      [undefined, 'refresh']
    ] as const) {
      assert.equal(googleDriveTokensAfterExchange(ALICE_REFRESH, body, refreshToken), undefined);
    }
  });
});
