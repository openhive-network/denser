import { isLoginTypeOffered } from '@smart-signer/lib/auth/known-login-type';

/**
 * Whether the login route accepts a sign-in with `loginType`: every one, unless
 * DENSER_SERVER_LOGIN_TYPES (a comma list of login type names) names the only ones it does.
 */
export function isLoginTypeAccepted(loginType: string): boolean {
  const configured = (process.env.DENSER_SERVER_LOGIN_TYPES ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return configured.length === 0 || configured.includes(loginType);
}

/**
 * Whether the login route accepts the message form of a login proof, a signature over the challenge
 * message without a transaction, which is what HiveAuth sends: only while HiveAuth is on and
 * DENSER_SERVER_LOGIN_MESSAGE_PROOF is `yes`.
 */
export function isMessageProofAccepted(): boolean {
  return isLoginTypeOffered('hiveauth') && process.env.DENSER_SERVER_LOGIN_MESSAGE_PROOF === 'yes';
}
