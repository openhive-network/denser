import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { sealData } from 'iron-session';
import type { NextApiRequest, NextApiResponse } from 'next';

const SITE = 'https://denser.example.org';
const PASSWORD = 'challenge-test-cookie-password-not-a-secret';

// Under node's type stripping the `@smart-signer/` and `@ui/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@smart-signer/lib/session': `data:text/javascript,${encodeURIComponent('export const cookieNamePrefix = "blog_";')}`,
  '@smart-signer/lib/set-cookie': new URL('../../set-cookie.ts', import.meta.url).href,
  '@ui/config/public-vars': `data:text/javascript,${encodeURIComponent(`export const configuredSiteDomain = "${SITE}/";`)}`
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { issueLoginChallenge, readIssuedLoginChallenge, LOGIN_CHALLENGE_COOKIE } = await import('./challenge.ts');

const CHALLENGE = /^https:\/\/denser\.example\.org#[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECOND = 1000;

interface Answer {
  headers: Record<string, string | string[]>;
  body: unknown;
}

async function requestChallenge(cookies: Record<string, string> = {}): Promise<Answer> {
  const answer: Answer = { headers: {}, body: undefined };
  const res = {
    getHeader: (name: string) => answer.headers[name.toLowerCase()],
    setHeader(name: string, value: string | string[]) {
      answer.headers[name.toLowerCase()] = value;
      return this;
    },
    json(body: unknown) {
      answer.body = body;
    }
  };
  // The handler reads only the cookies of the request and writes only headers and a JSON body
  await issueLoginChallenge({ cookies } as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answer;
}

const setCookies = (answer: Answer): string[] => [answer.headers['set-cookie'] ?? []].flat();
const challengeOf = (answer: Answer): string => (answer.body as { loginChallenge: string }).loginChallenge;
const sealOf = (answer: Answer): string => setCookies(answer)[0].split(';')[0].slice(`${LOGIN_CHALLENGE_COOKIE}=`.length);

/** A challenge cookie as this deployment seals one, issued `ageMs` ago */
async function sealed(challenge: string, ageMs: number, password = PASSWORD): Promise<Record<string, string>> {
  const seal = await sealData({ challenge, issuedAt: Date.now() - ageMs }, { password, ttl: 3600 });
  return { [LOGIN_CHALLENGE_COOKIE]: seal };
}

const ISSUED = `${SITE}#${crypto.randomUUID()}`;

describe('GET /api/auth/challenge', () => {
  beforeEach(() => {
    process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD = PASSWORD;
  });

  afterEach(() => {
    delete process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD;
    delete process.env.DENSER_SERVER_LOGIN_CHALLENGE_TTL_S;
  });

  test('a browser without a challenge gets `<site origin>#<uuid>`, its seal in an HttpOnly cookie for the lifetime', async () => {
    const answer = await requestChallenge();
    const loginChallenge = challengeOf(answer);
    assert.match(loginChallenge, CHALLENGE);
    assert.equal(LOGIN_CHALLENGE_COOKIE, 'blog_login_challenge_server');
    const [cookie, ...others] = setCookies(answer);
    assert.deepEqual(others, []);
    assert.ok(cookie.startsWith(`${LOGIN_CHALLENGE_COOKIE}=`));
    assert.ok(!cookie.includes(loginChallenge), 'the cookie holds a seal, not the challenge');
    assert.match(cookie, /; HttpOnly/);
    assert.match(cookie, /; Path=\//);
    assert.match(cookie, /; SameSite=Lax/);
    assert.match(cookie, /; Max-Age=600$/);
    assert.equal(await readIssuedLoginChallenge({ [LOGIN_CHALLENGE_COOKIE]: sealOf(answer) }), loginChallenge);
  });

  test('is never cached', async () => {
    assert.equal((await requestChallenge()).headers['cache-control'], 'no-store');
    assert.equal((await requestChallenge(await sealed(ISSUED, 0))).headers['cache-control'], 'no-store');
  });

  test('a browser whose challenge has at least half its life left gets the same one back and no new cookie', async () => {
    const answer = await requestChallenge(await sealed(ISSUED, 290 * SECOND));
    assert.deepEqual(answer.body, { loginChallenge: ISSUED });
    assert.deepEqual(setCookies(answer), []);
  });

  test('a browser whose challenge has less than half its life left gets a new one', async () => {
    const answer = await requestChallenge(await sealed(ISSUED, 310 * SECOND));
    assert.match(challengeOf(answer), CHALLENGE);
    assert.notEqual(challengeOf(answer), ISSUED);
    assert.equal(setCookies(answer).length, 1);
  });

  test('a cookie the server did not seal is replaced, whatever it holds', async () => {
    for (const value of ['chosen-by-the-page', crypto.randomUUID(), ISSUED]) {
      const answer = await requestChallenge({ [LOGIN_CHALLENGE_COOKIE]: value });
      assert.match(challengeOf(answer), CHALLENGE);
      assert.notEqual(challengeOf(answer), value);
      assert.equal(setCookies(answer).length, 1);
    }
  });

  test('two browsers get different challenges', async () => {
    assert.notEqual(challengeOf(await requestChallenge()), challengeOf(await requestChallenge()));
  });

  test('takes its lifetime from DENSER_SERVER_LOGIN_CHALLENGE_TTL_S, within 10 to 3600 s', async () => {
    const maxAge = async (setting: string) => {
      process.env.DENSER_SERVER_LOGIN_CHALLENGE_TTL_S = setting;
      return /Max-Age=(\d+)/.exec(setCookies(await requestChallenge())[0])?.[1];
    };
    assert.equal(await maxAge('120'), '120');
    assert.equal(await maxAge('5'), '10');
    assert.equal(await maxAge('86400'), '3600');
    assert.equal(await maxAge('soon'), '600');
  });

  test('clears the JS-readable challenge cookie a browser still holds', async () => {
    const answer = await requestChallenge({ ...(await sealed(ISSUED, 0)), blog_login_challenge: ISSUED });
    const [cleared, ...others] = setCookies(answer);
    assert.deepEqual(others, []);
    assert.match(cleared, /^blog_login_challenge=;/);
    assert.match(cleared, /; Max-Age=0/);
    assert.match(cleared, /; Path=\//);
  });
});

describe('readIssuedLoginChallenge', () => {
  beforeEach(() => {
    process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD = PASSWORD;
  });

  afterEach(() => {
    delete process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD;
    delete process.env.DENSER_SERVER_LOGIN_CHALLENGE_TTL_S;
  });

  test('reads a challenge this deployment sealed within its lifetime', async () => {
    assert.equal(await readIssuedLoginChallenge(await sealed(ISSUED, 599 * SECOND)), ISSUED);
  });

  test('refuses a challenge older than the lifetime', async () => {
    assert.equal(await readIssuedLoginChallenge(await sealed(ISSUED, 601 * SECOND)), undefined);
    process.env.DENSER_SERVER_LOGIN_CHALLENGE_TTL_S = '60';
    assert.equal(await readIssuedLoginChallenge(await sealed(ISSUED, 61 * SECOND)), undefined);
  });

  test('refuses a challenge issued more than 60 s in the future, and takes one less', async () => {
    assert.equal(await readIssuedLoginChallenge(await sealed(ISSUED, -61 * SECOND)), undefined);
    assert.equal(await readIssuedLoginChallenge(await sealed(ISSUED, -59 * SECOND)), ISSUED);
  });

  test('refuses a seal of another password, another origin or no challenge shape', async () => {
    assert.equal(await readIssuedLoginChallenge(await sealed(ISSUED, 0, 'another-deployment-cookie-password-0000')), undefined);
    assert.equal(await readIssuedLoginChallenge(await sealed(`https://look-alike.example.org#${crypto.randomUUID()}`, 0)), undefined);
    assert.equal(await readIssuedLoginChallenge(await sealed(crypto.randomUUID(), 0)), undefined);
    assert.equal(await readIssuedLoginChallenge(await sealed(`${SITE}#not-a-uuid`, 0)), undefined);
  });

  test('refuses a cookie written by the client and a missing one', async () => {
    for (const value of ['any text', crypto.randomUUID(), ISSUED, 'Fe26.2**a*b*c*d*e*f*g~2']) {
      assert.equal(await readIssuedLoginChallenge({ [LOGIN_CHALLENGE_COOKIE]: value }), undefined);
    }
    assert.equal(await readIssuedLoginChallenge({}), undefined);
  });
});
