import { createHash } from 'node:crypto';
import type { IncomingHttpHeaders } from 'http';
import type { GoogleDriveTokenBinding, User } from '@smart-signer/types/common';
import { getLogger } from '@ui/lib/logging';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';
import { csrfHeaderName } from '@smart-signer/lib/csrf-protection';
import { isSameOriginRequest } from '@smart-signer/lib/same-origin-request';
import { readIssuedLoginChallenge } from '@smart-signer/lib/api-handlers/auth/challenge';

const logger = getLogger('google-drive-auth');

/** What the Google Drive token routes read of a request to decide whether it may use the app's Google client */
export interface IGoogleDriveTokenRequest {
  headers: IncomingHttpHeaders;
  cookies: Partial<Record<string, string>>;
  /** The user of the request's server session, undefined when it has none or it could not be read */
  user: User | undefined;
  /** The refresh tokens the session's code exchanges got (`IronSessionData.googleDriveTokens`) */
  googleDriveTokens: GoogleDriveTokenBinding[] | undefined;
}

/** How many accounts' refresh tokens a session keeps: a further account's code exchange drops the oldest */
export const MAX_GOOGLE_DRIVE_TOKEN_ACCOUNTS = 4;

const hashRefreshToken = (refreshToken: string): string =>
  createHash('sha256').update(refreshToken).digest('base64url');

/**
 * The session's refresh tokens once a code exchange got `refreshToken` for the account `body.username`
 * names: that account's earlier token replaced, at most `MAX_GOOGLE_DRIVE_TOKEN_ACCOUNTS` accounts.
 * Undefined, for the session to stay as it is, when Google returned no refresh token or the body
 * names no valid account name.
 */
export function googleDriveTokensAfterExchange(
  bindings: GoogleDriveTokenBinding[] | undefined,
  body: unknown,
  refreshToken: string | null | undefined
): GoogleDriveTokenBinding[] | undefined {
  const account = typeof body === 'object' && body !== null ? Reflect.get(body, 'username') : undefined;
  if (!refreshToken || typeof account !== 'string' || checkAccountNameFormat(account)) return undefined;
  const others = (bindings ?? []).filter((binding) => binding.account !== account);
  return [...others, { account, tokenHash: hashRefreshToken(refreshToken) }].slice(-MAX_GOOGLE_DRIVE_TOKEN_ACCOUNTS);
}

/** Whether a code exchange of the request's session got `refreshToken` for the session's signed-in user */
function isSessionsOwnRefreshToken(request: IGoogleDriveTokenRequest, refreshToken: string): boolean {
  const username = request.user?.username;
  const tokenHash = hashRefreshToken(refreshToken);
  return !!request.googleDriveTokens?.some((binding) => binding.account === username && binding.tokenHash === tokenHash);
}

export interface IGoogleDriveTokenAnswer {
  status: number;
  body: { accessToken?: string; error?: string };
}

/** Why the request did not come from a page of this site, or undefined when it did */
function crossSiteRefusal(headers: IncomingHttpHeaders): string | undefined {
  if (!Object.hasOwn(headers, csrfHeaderName)) return `Missing ${csrfHeaderName} header`;
  if (!isSameOriginRequest(headers)) return 'Cross-origin request';
  return undefined;
}

/**
 * Why the request may not exchange a Google authorization code with the app's Google OAuth client,
 * or undefined when it may: it must carry the CSRF header, come from a page of this site and have
 * a signed-in server session. A sign-in exchanges its code before its session exists, after
 * fetching the login challenge, so a login challenge this deployment issued and that may still sign
 * in (`readIssuedLoginChallenge`) stands in for the session.
 */
export async function googleDriveCodeExchangeRefusal(request: IGoogleDriveTokenRequest): Promise<string | undefined> {
  const crossSite = crossSiteRefusal(request.headers);
  if (crossSite) return crossSite;
  if (request.user?.isLoggedIn || (await readIssuedLoginChallenge(request.cookies))) return undefined;
  return 'No signed-in session';
}

/**
 * Why the request may not refresh a Google access token with the app's Google OAuth client, or
 * undefined when it may: as `googleDriveCodeExchangeRefusal`, but only a signed-in server session
 * will do. The login challenge cookie is anyone's for the asking, so it would let a copied refresh
 * token be used from anywhere.
 */
export function googleDriveRefreshRefusal(request: IGoogleDriveTokenRequest): string | undefined {
  const crossSite = crossSiteRefusal(request.headers);
  if (crossSite) return crossSite;
  return request.user?.isLoggedIn ? undefined : 'No signed-in session';
}

/**
 * `POST /api/google-drive/refresh` with the JSON body `{ refreshToken }`: `200 { accessToken }`
 * from `refreshAccessToken`; `403` to a request `googleDriveRefreshRefusal` refuses, or for a
 * refresh token no code exchange of the session got for its signed-in user, without calling it;
 * `400` without a refresh token; `500` when it fails.
 */
export async function answerGoogleDriveRefresh(
  request: IGoogleDriveTokenRequest,
  body: unknown,
  refreshAccessToken: (refreshToken: string) => Promise<string | null | undefined>
): Promise<IGoogleDriveTokenAnswer> {
  const refusal = googleDriveRefreshRefusal(request);
  if (refusal) {
    logger.info('Refused Google Drive token refresh: %s', refusal);
    return { status: 403, body: { error: 'Forbidden' } };
  }

  const refreshToken = typeof body === 'object' && body !== null ? Reflect.get(body, 'refreshToken') : undefined;
  if (!refreshToken || typeof refreshToken !== 'string') {
    logger.debug('Received invalid Google Drive refresh token format');
    return { status: 400, body: { error: 'Invalid refresh token format' } };
  }

  if (!isSessionsOwnRefreshToken(request, refreshToken)) {
    logger.info('Refused Google Drive token refresh: a refresh token the session did not get for %s', request.user?.username);
    return { status: 403, body: { error: 'Forbidden' } };
  }

  try {
    const accessToken = await refreshAccessToken(refreshToken);
    return { status: 200, body: { accessToken: accessToken ?? undefined } };
  } catch (error) {
    logger.error('Error refreshing Google Drive access token: %s', error instanceof Error ? error.message : 'Unknown error');
    return { status: 500, body: { error: 'Internal server error' } };
  }
}
