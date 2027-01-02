import createHttpError from 'http-errors';
import type { NextApiHandler, NextApiRequest } from 'next';
import { getIronSession } from 'iron-session';
import type { FullAccount } from '@hive/common-hiveio-packages/wax';
import { sessionOptions } from '@smart-signer/lib/session';
import { getAccount } from '@transaction/lib/hive-api';
import { getChain } from '@transaction/lib/chain';
import { errorNameAndMessage } from '@transaction/lib/describe-error';
import { isTransportError } from '@transaction/lib/wax-errors';
import { postLoginSchema, type PostLoginSchema } from '@smart-signer/lib/auth/utils';
import { LoginType, User } from '@smart-signer/types/common';
import { IronSessionData } from '@smart-signer/types/common';
import { checkCsrfHeader } from '@smart-signer/lib/csrf-protection';
import { verifyLoginChallenge } from '@smart-signer/lib/verify-login-challenge';
import { hiveAuthLoginMessage } from '@smart-signer/lib/hiveauth/login-message';
import { getLogger } from '@hive/ui/lib/logging';
import { siteConfig } from '@hive/ui/config/site';
import { getChatAuthToken } from '@smart-signer/lib/rocket-chat';
import {
  logLoginEvent,
  logLoginRefusedEvent,
  getClientIpFromApiRequest,
  type LoginSignature
} from '@smart-signer/lib/event-logging';
import { readLoginKeys } from '@smart-signer/lib/auth/strict-login';
import { setAccountInfoCookie } from '@smart-signer/lib/account-info-cookie';
import { addAccount, setSessionUser } from '@smart-signer/lib/auth/accounts';
import { endCurrentChatSession } from '@smart-signer/lib/auth/chat-session';
import { chatSessionEnder } from '@smart-signer/lib/auth/chat-session-ender';
import { chatEligibilityRules, isEligibleForChat } from '@smart-signer/lib/auth/chat-eligibility';
import { loginTransactionRefusal } from '@smart-signer/lib/auth/login-proof';
import { isLoginTypeAccepted, isMessageProofAccepted } from '@smart-signer/lib/auth/login-settings';
import { describeLoginRefusal } from '@smart-signer/lib/auth/login-refusal';
import { ensureSessionUid, readSessionUid } from '@smart-signer/lib/session-uid-cookie';
import { readIssuedLoginChallenge } from '@smart-signer/lib/api-handlers/auth/challenge';

const logger = getLogger('app');

const CLOCK_REFUSAL =
  "The sign-in expires more than 24 hours from the server's time. Set your device's date and time correctly and sign in again.";

/** The error that refuses the login: `message` is for the client, `logReason`, fixed text, for the log */
function refusal(status: number, message: string, logReason: string): createHttpError.HttpError {
  return createHttpError(status, message, { logReason });
}

/** `reason`, unless `error` means the API node could not make the check: not a sign of guessing */
function checkFailureReason(error: unknown, reason: string): string {
  return isTransportError(error) ? 'api_unavailable' : reason;
}

interface IVerifiedProof extends Omit<LoginSignature, 'keyType'> {
  strict: boolean;
  signInPublicKey?: string;
}

/** The parsed `txJSON`, null for the message form (no transaction); 400 when it is not JSON */
function parseLoginTransaction(txJSON: string): unknown {
  if (!txJSON) return null;
  try {
    return JSON.parse(txJSON);
  } catch (error) {
    if (error instanceof SyntaxError) throw refusal(400, 'txJSON is not JSON', 'tx_not_json');
    throw error;
  }
}

/** The chain account of `username`; 404 when there is none */
async function readChainAccount(username: string): Promise<FullAccount> {
  const chainAccount: FullAccount | undefined = await getAccount(username);
  if (!chainAccount) throw refusal(404, `Hive user ${username} not found`, 'no_such_account');
  return chainAccount;
}

/** Checks the signature of the login transaction of `data`, already checked for its claim; 401 when it does not verify */
async function verifyLoginTransaction(data: PostLoginSchema, chainAccount: FullAccount): Promise<IVerifiedProof> {
  try {
    const chain = await getChain();
    await chain.api.database_api.verify_authority({ trx: JSON.parse(data.txJSON), pack: data.pack });
  } catch (verifyError) {
    // Name and message only: the error of a failed API call carries its request, the signed proof
    logger.error('Signature verification failed for user %s: %s', data.username, errorNameAndMessage(verifyError));
    throw refusal(401, 'Signature verification failed', checkFailureReason(verifyError, 'signature_refused'));
  }
  const keys = await readLoginKeys(data, chainAccount);
  const signer = keys.strict ? 'own' : keys.signingKeys.length > 0 ? 'granted' : 'unknown';
  return { ...keys, signer };
}

/** Checks the HiveAuth signature of the challenge message; 401 when it is not the account's */
async function verifyLoginMessage(
  data: PostLoginSchema,
  chainAccount: FullAccount,
  loginChallenge: string
): Promise<IVerifiedProof> {
  const message = hiveAuthLoginMessage(loginChallenge);
  const challengeKey = await verifyLoginChallenge(chainAccount, data.signatures, message, data.keyType);
  if (challengeKey === null) throw refusal(401, 'Invalid username or password', 'signature_refused');
  return { strict: false, signInPublicKey: challengeKey, signer: 'own', signingKeys: [challengeKey] };
}

/** The Rocket.Chat token and OAuth consent a sign-in of `username` gets, when the chat rules let it chat */
async function signInChat(username: string, strict: boolean): Promise<Pick<User, 'chatAuthToken' | 'oauthConsent'>> {
  const signedOut = { chatAuthToken: '', oauthConsent: {} };
  if (
    siteConfig.chatProvider !== 'rocketchat' ||
    !siteConfig.openhiveChatIframeIntegrationEnable ||
    !isEligibleForChat({ isLoggedIn: true, strict, username }, chatEligibilityRules(siteConfig))
  ) {
    return signedOut;
  }
  const result = await getChatAuthToken(username);
  logger.info('getChatAuthToken result: success=%s, hasToken=%s', result.success, !!result.data?.authToken);
  if (!result.success) return signedOut;
  return { chatAuthToken: result.data.authToken, oauthConsent: { [siteConfig.openhiveChatClientId]: true } };
}

/** Logs the login of `req` that `error` refused; its body may be anything, no schema has passed it */
function logRefusal(req: NextApiRequest, error: unknown): void {
  const body: unknown = req.body;
  const field = (name: string): unknown => (typeof body === 'object' && body !== null ? Reflect.get(body, name) : undefined);
  logLoginRefusedEvent({
    ip: getClientIpFromApiRequest(req),
    username: field('username'),
    loginType: field('loginType'),
    uuid: readSessionUid(req),
    ...describeLoginRefusal(error)
  });
}

/** Opens the session `loginUser` describes, or throws why not */
const openLoginSession: NextApiHandler<User> = async (req, res) => {
  checkCsrfHeader(req);

  const loginChallenge = await readIssuedLoginChallenge(req.cookies);
  if (!loginChallenge) {
    throw refusal(401, 'Invalid login challenge', 'no_challenge');
  }

  const data: PostLoginSchema = await postLoginSchema.parseAsync(req.body);
  const { username, loginType, keyType } = data;
  if (!isLoginTypeAccepted(loginType)) {
    throw refusal(403, 'Login type not accepted', 'login_type_not_accepted');
  }

  const tx = parseLoginTransaction(data.txJSON);
  if (!tx && (loginType !== LoginType.hiveauth || !isMessageProofAccepted())) {
    throw refusal(403, 'Login without a transaction not accepted', 'no_transaction');
  }
  if (tx) {
    const mismatch = loginTransactionRefusal(tx, { username, keyType, loginType, challenge: loginChallenge });
    if (mismatch === 'clock') throw refusal(401, CLOCK_REFUSAL, 'wrong_clock');
    if (mismatch) throw refusal(401, 'Invalid login challenge', 'wrong_transaction');
  }

  const chainAccount = await readChainAccount(username);
  const { strict, signInPublicKey, ...signature } = tx
    ? await verifyLoginTransaction(data, chainAccount)
    : await verifyLoginMessage(data, chainAccount, loginChallenge);

  const user: User = {
    isLoggedIn: true,
    username,
    avatarUrl: chainAccount.profile?.profile_image || '',
    loginType,
    keyType,
    authenticateOnBackend: true,
    ...(await signInChat(username, strict)),
    strict,
    ...(signInPublicKey && { signInPublicKey }),
    ...(!signInPublicKey && signature.signer === 'granted' && { grantedSignIn: true })
  };
  const session = await getIronSession<IronSessionData>(req, res, sessionOptions);
  // The same user signing in again keeps their Matrix devices, which Element in the drawer still uses
  endCurrentChatSession(session, chatSessionEnder(), user);
  session.accounts = addAccount(session.accounts ?? [], session.user, user);
  setSessionUser(session, user);
  await session.save();

  // Set after verify_authority + session.save() so the values are trustworthy
  setAccountInfoCookie(res, username, loginType);

  // Log login event atomically with session creation
  const uid = ensureSessionUid(req, res);
  logLoginEvent(getClientIpFromApiRequest(req), username, loginType, uid, { keyType, ...signature });

  res.json(user);
};

/**
 * `POST /api/auth/login`: opens the server session for a proof of the login challenge this
 * deployment issued to the browser (`readIssuedLoginChallenge`); 401 without one, before any API
 * call. The proof is a login transaction of exactly the shape `loginTransactionRefusal` takes,
 * signed for the account (401 otherwise, with its own text for an expiration more than 24 hours
 * off), or, only where `isMessageProofAccepted`, a HiveAuth signature of the challenge message (403
 * otherwise). 403 for a login type `isLoginTypeAccepted` refuses; 400 for a `txJSON` that is not
 * JSON. Every session it opens is `authenticateOnBackend`, whatever the body says.
 * A login that opens none is logged, without what the client sent in place of an account or login type.
 */
export const loginUser: NextApiHandler<User> = async (req, res) => {
  try {
    await openLoginSession(req, res);
  } catch (error) {
    logRefusal(req, error);
    throw error;
  }
};
