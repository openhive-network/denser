import type { ITransaction, TTransactionPackType } from '@hiveio/wax';
import { GOOGLE_DRIVE_AUTH_PATH, GOOGLE_DRIVE_REFRESH_PATH, googleDriveApiUrl } from '@smart-signer/lib/google-drive-urls';
import { csrfHeaderName } from '@smart-signer/lib/csrf-protection';
import { fetchLoginChallenge } from '@smart-signer/lib/auth/login-challenge';
import { getOperationForLogin } from '@smart-signer/lib/login-operation';
import { fetchJson } from '@smart-signer/lib/fetch-json';
import { getChain } from '@transaction/lib/chain';
import { GoogleDriveSessionEndedError } from '@smart-signer/lib/signer/google-drive-session-ended';
import { sameSessionCheck } from '@smart-signer/lib/signer/same-session-check';
import { requestInSameSession } from '@smart-signer/lib/auth/late-session';
import { appApiPath } from '@ui/lib/app-api-path';
import { KeyType, LoginType } from '@smart-signer/types/common';
import type { User } from '@smart-signer/types/common';

/** What the app's Google Drive token routes answer */
export interface GoogleDriveTokens {
  accessToken: string;
  /** Sent by a code exchange only when Google issued one */
  refreshToken?: string;
}

/**
 * A Google Drive token route answered 403: the request has no signed-in server session (nor, for
 * a code exchange, a login challenge cookie), or did not come from a page of this site.
 */
export class GoogleDriveTokenRefusedError extends Error {
  constructor(path: string) {
    super(`${path} refused the request: no signed-in session`);
    this.name = 'GoogleDriveTokenRefusedError';
  }
}

const LOGIN_TRANSACTION_LIFETIME_HOURS = 1;

async function postTokenRequest(path: string, body: Record<string, string>, failure: string): Promise<GoogleDriveTokens> {
  const response = await fetch(googleDriveApiUrl(window.location.origin, path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [csrfHeaderName]: '1' },
    body: JSON.stringify(body)
  });
  if (response.status === 403) throw new GoogleDriveTokenRefusedError(path);
  if (!response.ok) throw new Error(failure);
  return response.json();
}

/** A new access token for `refreshToken`; rejects with GoogleDriveTokenRefusedError without a signed-in session */
export function refreshGoogleDriveAccessToken(refreshToken: string): Promise<GoogleDriveTokens> {
  return postTokenRequest(GOOGLE_DRIVE_REFRESH_PATH, { refreshToken }, 'Failed to refresh Google Drive access token');
}

/**
 * Exchanges a Google authorization code (`body.code`, with the redirect flow's `redirectUri`) for
 * the tokens of `username`'s Google Drive, naming `username` to the route, which records the refresh
 * token for that account in the server session: the refresh route serves it to this session alone.
 * Refused for lack of a signed-in session while the browser is signed in to `username` with Google
 * Drive with `signInKeyType`, it fetches a login challenge,
 * whose cookie the route takes in place of the session, and exchanges the same code once more (the
 * route refuses before Google sees the code); the challenge is then returned with the tokens, for
 * `signInAgainWithGoogleDrive` to sign. Rejects with GoogleDriveSessionEndedError when refused
 * without `signInKeyType`, or when fetching the challenge or the second exchange fails.
 */
export async function exchangeGoogleDriveCode(
  body: Record<string, string>,
  username: string,
  signInKeyType: KeyType | undefined
): Promise<GoogleDriveTokens & { loginChallenge?: string }> {
  const exchange = () => postTokenRequest(GOOGLE_DRIVE_AUTH_PATH, { ...body, username }, 'Failed to exchange code for tokens');
  try {
    return await exchange();
  } catch (error) {
    if (!(error instanceof GoogleDriveTokenRefusedError)) throw error;
    if (!signInKeyType) throw new GoogleDriveSessionEndedError(username, KeyType.posting, { cause: error });
  }
  try {
    const loginChallenge = await fetchLoginChallenge();
    return { ...(await exchange()), loginChallenge };
  } catch (error) {
    throw new GoogleDriveSessionEndedError(username, signInKeyType, { cause: error });
  }
}

/** The Google Drive wallet's part in signing a transaction: it adds its signature */
export interface GoogleDriveLoginSigner {
  signTransaction(transaction: ITransaction): Promise<void>;
}

/**
 * Creates the server session as a Google Drive sign-in does: signs the login transaction of
 * `loginChallenge` for `username` with `keyType` through `signer`, and sends it to the login route.
 * Rejects when signing or the login fails, or the session it made is not `username`'s, and with
 * SignedOutError when `username` signed out or was switched away from meanwhile: sending nothing, or,
 * once the login was sent, taking back the server session it opened.
 */
export async function signInAgainWithGoogleDrive({
  username,
  keyType,
  loginChallenge,
  pack,
  signer
}: {
  username: string;
  keyType: KeyType;
  loginChallenge: string;
  pack: TTransactionPackType;
  signer: GoogleDriveLoginSigner;
}): Promise<void> {
  const requireSession = sameSessionCheck(username);
  const chain = await getChain();
  const operation = await getOperationForLogin(username, keyType, loginChallenge, LoginType.google);
  const expiration = new Date();
  expiration.setHours(expiration.getHours() + LOGIN_TRANSACTION_LIFETIME_HOURS);
  const transaction = await chain.createTransaction(expiration);
  transaction.pushOperation(operation);
  transaction.validate();
  await signer.signTransaction(transaction);

  const signatures = { posting: '', active: '', [keyType]: transaction.transaction.signatures[0] };
  const user = await requestInSameSession(requireSession, () =>
    fetchJson<User>(appApiPath('/api/auth/login'), {
      method: 'POST',
      headers: [
        ['content-type', 'application/json'],
        [csrfHeaderName, '1']
      ],
      body: JSON.stringify({
        username,
        loginType: LoginType.google,
        keyType,
        txJSON: transaction.toApi(),
        pack,
        signatures,
        authenticateOnBackend: true
      })
    })
  );
  if (!user.isLoggedIn || user.username !== username) {
    throw new Error(`The login route signed in ${user.username || 'no one'} instead of ${username}`);
  }
}
