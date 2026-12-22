import createHttpError from 'http-errors';
import { NextApiHandler } from 'next';
import { getIronSession } from 'iron-session';
import type { FullAccount } from '@hive/common-hiveio-packages/wax';
import { sessionOptions } from '@smart-signer/lib/session';
import { getAccount } from '@transaction/lib/hive-api';
import { getChain } from '@transaction/lib/chain';
import { errorNameAndMessage } from '@transaction/lib/describe-error';
import { postLoginSchema, PostLoginSchema } from '@smart-signer/lib/auth/utils';
import { LoginType, User } from '@smart-signer/types/common';
import { IronSessionData } from '@smart-signer/types/common';
import { checkCsrfHeader } from '@smart-signer/lib/csrf-protection';
import { verifyLoginChallenge } from '@smart-signer/lib/verify-login-challenge';
import { verifyLogin } from '@smart-signer/lib/verify-login';
import { hiveAuthLoginMessage } from '@smart-signer/lib/hiveauth/login-message';
import { getLogger } from '@hive/ui/lib/logging';
import { siteConfig } from '@hive/ui/config/site';
import { getChatAuthToken } from '@smart-signer/lib/rocket-chat';
import { logLoginEvent, getClientIpFromApiRequest } from '@smart-signer/lib/event-logging';
import { setAccountInfoCookie } from '@smart-signer/lib/account-info-cookie';
import { addAccount, setSessionUser } from '@smart-signer/lib/auth/accounts';
import { endCurrentChatSession } from '@smart-signer/lib/auth/chat-session';
import { chatSessionEnder } from '@smart-signer/lib/auth/chat-session-ender';
import { chatEligibilityRules, isEligibleForChat } from '@smart-signer/lib/auth/chat-eligibility';
import { loginTransactionRefusal } from '@smart-signer/lib/auth/login-proof';
import { isLoginTypeAccepted, isMessageProofAccepted } from '@smart-signer/lib/auth/login-settings';
import { ensureSessionUid } from '@smart-signer/lib/session-uid-cookie';
import { readIssuedLoginChallenge } from '@smart-signer/lib/api-handlers/auth/challenge';

const logger = getLogger('app');

const CLOCK_REFUSAL =
  "The sign-in expires more than 24 hours from the server's time. Set your device's date and time correctly and sign in again.";

interface IVerifiedProof {
  strict: boolean;
  signInPublicKey?: string;
}

/** The parsed `txJSON`, null for the message form (no transaction); 400 when it is not JSON */
function parseLoginTransaction(txJSON: string): unknown {
  if (!txJSON) return null;
  try {
    return JSON.parse(txJSON);
  } catch (error) {
    if (error instanceof SyntaxError) throw new createHttpError.BadRequest('txJSON is not JSON');
    throw error;
  }
}

/** The chain account of `username`; 404 when there is none */
async function readChainAccount(username: string): Promise<FullAccount> {
  const chainAccount: FullAccount | undefined = await getAccount(username);
  if (!chainAccount) throw new createHttpError.NotFound(`Hive user ${username} not found`);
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
    throw new createHttpError.Unauthorized('Signature verification failed');
  }
  try {
    const { strict, signInPublicKey } = await verifyLogin(data, chainAccount);
    return { strict, signInPublicKey };
  } catch (error) {
    logger.error('Failed to create user object for %s: %s', data.username, errorNameAndMessage(error));
    throw new createHttpError.Unauthorized('Invalid username or password');
  }
}

/** Checks the HiveAuth signature of the challenge message; 401 when it is not the account's */
async function verifyLoginMessage(
  data: PostLoginSchema,
  chainAccount: FullAccount,
  loginChallenge: string
): Promise<IVerifiedProof> {
  const message = hiveAuthLoginMessage(loginChallenge);
  const challengeKey = await verifyLoginChallenge(chainAccount, data.signatures, message, data.keyType);
  if (challengeKey === null) throw new createHttpError.Unauthorized('Invalid username or password');
  return { strict: false, signInPublicKey: challengeKey };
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

/**
 * `POST /api/auth/login`: opens the server session for a proof of the login challenge this
 * deployment issued to the browser (`readIssuedLoginChallenge`); 401 without one, before any API
 * call. The proof is a login transaction of exactly the shape `loginTransactionRefusal` takes,
 * signed for the account (401 otherwise, with its own text for an expiration more than 24 hours
 * off), or, only where `isMessageProofAccepted`, a HiveAuth signature of the challenge message (403
 * otherwise). 403 for a login type `isLoginTypeAccepted` refuses; 400 for a `txJSON` that is not
 * JSON. Every session it opens is `authenticateOnBackend`, whatever the body says.
 */
export const loginUser: NextApiHandler<User> = async (req, res) => {
  checkCsrfHeader(req);

  const loginChallenge = await readIssuedLoginChallenge(req.cookies);
  if (!loginChallenge) {
    throw new createHttpError.Unauthorized('Invalid login challenge');
  }

  const data: PostLoginSchema = await postLoginSchema.parseAsync(req.body);
  const { username, loginType, keyType } = data;
  if (!isLoginTypeAccepted(loginType)) {
    throw new createHttpError.Forbidden('Login type not accepted');
  }

  const tx = parseLoginTransaction(data.txJSON);
  if (!tx && (loginType !== LoginType.hiveauth || !isMessageProofAccepted())) {
    throw new createHttpError.Forbidden('Login without a transaction not accepted');
  }
  if (tx) {
    const refusal = loginTransactionRefusal(tx, { username, keyType, loginType, challenge: loginChallenge });
    if (refusal === 'clock') throw new createHttpError.Unauthorized(CLOCK_REFUSAL);
    if (refusal) throw new createHttpError.Unauthorized('Invalid login challenge');
  }

  const chainAccount = await readChainAccount(username);
  const { strict, signInPublicKey } = tx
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
    ...(signInPublicKey && { signInPublicKey })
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
  logLoginEvent(getClientIpFromApiRequest(req), username, loginType, uid);

  res.json(user);
};
