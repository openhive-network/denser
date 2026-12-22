import type { NextApiHandler, NextApiResponse } from 'next';
import { sealData, unsealData } from 'iron-session';
import { cookieNamePrefix } from '@smart-signer/lib/session';
import { appendSetCookie, httpOnlyCookieAttributes } from '@smart-signer/lib/set-cookie';
import type { LoginChallengeResponse } from '@smart-signer/lib/auth/login-challenge';
import { configuredSiteDomain } from '@ui/config/public-vars';

/**
 * The HttpOnly cookie holding the seal of the login challenge this server issued, which a login
 * transaction must sign; `readIssuedLoginChallenge` opens it.
 */
export const LOGIN_CHALLENGE_COOKIE = `${cookieNamePrefix}login_challenge_server`;

// The JS-readable copy pages used to be served with; cleared where a browser still has it.
const LEGACY_READABLE_CHALLENGE_COOKIE = `${cookieNamePrefix}login_challenge`;

const DEFAULT_LIFETIME_S = 600;
const MIN_LIFETIME_S = 10;
const MAX_LIFETIME_S = 3600;
/** How far ahead of this server's clock another replica may have stamped a challenge */
const MAX_FUTURE_SKEW_MS = 60_000;
const MS_PER_SECOND = 1000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface IssuedLoginChallenge {
  challenge: string;
  /** When it was issued, in ms since the epoch */
  issuedAt: number;
}

/** How long an issued challenge signs in, in seconds: DENSER_SERVER_LOGIN_CHALLENGE_TTL_S, 10 to 3600, default 600 */
export function loginChallengeLifetimeSeconds(): number {
  const configured = Number(process.env.DENSER_SERVER_LOGIN_CHALLENGE_TTL_S);
  if (!Number.isInteger(configured) || configured <= 0) return DEFAULT_LIFETIME_S;
  return Math.min(MAX_LIFETIME_S, Math.max(MIN_LIFETIME_S, configured));
}

function siteOrigin(): string {
  return new URL(configuredSiteDomain).origin;
}

function sealPassword(): string {
  const password = process.env.DENSER_SERVER_SECRET_COOKIE_PASSWORD;
  if (!password) throw new Error('DENSER_SERVER_SECRET_COOKIE_PASSWORD environment variable is required');
  return password;
}

function isIssuedLoginChallenge(data: unknown): data is IssuedLoginChallenge {
  return (
    typeof data === 'object' &&
    data !== null &&
    typeof Reflect.get(data, 'challenge') === 'string' &&
    Number.isFinite(Reflect.get(data, 'issuedAt'))
  );
}

/** Whether `challenge` is `<this site's origin>#<uuid>` */
function namesThisSite(challenge: string): boolean {
  const prefix = `${siteOrigin()}#`;
  return challenge.startsWith(prefix) && UUID_PATTERN.test(challenge.slice(prefix.length));
}

/**
 * The challenge sealed in `cookie`, when this deployment sealed it for its own origin, it is no
 * older than the lifetime and was not issued more than 60 s ahead of `now`; undefined otherwise.
 */
async function openSeal(cookie: string | undefined, now: number): Promise<IssuedLoginChallenge | undefined> {
  if (!cookie) return undefined;
  let data: unknown;
  try {
    data = await unsealData(cookie, { password: sealPassword(), ttl: loginChallengeLifetimeSeconds() });
  } catch {
    // Any text the browser sends in the cookie lands here: one that does not open is no challenge
    return undefined;
  }
  if (!isIssuedLoginChallenge(data) || !namesThisSite(data.challenge)) return undefined;
  const age = now - data.issuedAt;
  if (age > loginChallengeLifetimeSeconds() * MS_PER_SECOND || age < -MAX_FUTURE_SKEW_MS) return undefined;
  return data;
}

/**
 * The login challenge this deployment issued to the browser of `cookies` and that may still sign
 * in, or undefined when its challenge cookie holds none: missing, not sealed here, naming another
 * origin, older than the lifetime or issued more than 60 s in the future.
 */
export async function readIssuedLoginChallenge(
  cookies: Partial<Record<string, string>>,
  now = Date.now()
): Promise<string | undefined> {
  return (await openSeal(cookies[LOGIN_CHALLENGE_COOKIE], now))?.challenge;
}

/** Whether `issued` has at least half its lifetime left at `now` */
function hasHalfItsLifeLeft(issued: IssuedLoginChallenge, now: number): boolean {
  return now - issued.issuedAt <= (loginChallengeLifetimeSeconds() * MS_PER_SECOND) / 2;
}

/** A new challenge issued at `now`, its seal set as the challenge cookie of `res` for the lifetime */
async function issueNewChallenge(res: NextApiResponse, now: number): Promise<IssuedLoginChallenge> {
  const lifetime = loginChallengeLifetimeSeconds();
  const issued: IssuedLoginChallenge = { challenge: `${siteOrigin()}#${crypto.randomUUID()}`, issuedAt: now };
  const seal = await sealData(issued, { password: sealPassword(), ttl: lifetime });
  appendSetCookie(res, `${LOGIN_CHALLENGE_COOKIE}=${seal}; ${httpOnlyCookieAttributes()}; Max-Age=${lifetime}`);
  return issued;
}

/**
 * `GET /api/auth/challenge`: the login challenge for this browser, `<site origin>#<random UUID>`,
 * in the body; the HttpOnly `LOGIN_CHALLENGE_COOKIE` holds its seal with the time it was issued,
 * for the lifetime. A browser whose cookie holds a challenge with at least half its lifetime left
 * gets the same one back, so a sign-in started in another tab still matches the cookie; any other
 * gets a new one. Never cached.
 */
export const issueLoginChallenge: NextApiHandler<LoginChallengeResponse> = async (req, res) => {
  const now = Date.now();
  const current = await openSeal(req.cookies[LOGIN_CHALLENGE_COOKIE], now);
  const issued = current && hasHalfItsLifeLeft(current, now) ? current : await issueNewChallenge(res, now);
  if (req.cookies[LEGACY_READABLE_CHALLENGE_COOKIE] !== undefined) {
    appendSetCookie(res, `${LEGACY_READABLE_CHALLENGE_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ loginChallenge: issued.challenge });
};
