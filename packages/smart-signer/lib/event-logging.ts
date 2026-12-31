import type { NextApiRequest } from 'next';
import { LoginType } from '@smart-signer/types/common';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';
import { loggedIp, loggedSessionId, NOT_PRINTED, UNKNOWN_IP } from '@ui/lib/log-fields';

const LOGIN_TYPES: ReadonlySet<unknown> = new Set(Object.values(LoginType));

/**
 * Extract client IP from a Next.js API request (Node.js runtime).
 * For Edge Runtime (NextRequest), use getClientIp from @hive/middleware/lib/common-utils.
 */
export function getClientIpFromApiRequest(req: NextApiRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
  return req.socket?.remoteAddress || UNKNOWN_IP;
}

/**
 * The fields every event line starts with. The client chooses the address (`x-forwarded-for`) and
 * the session id (its cookie, percent-decoded), so each is printed only in its own form: neither
 * can add a field or a line.
 */
function eventFields(ip: string | undefined, account: string, loginType: string, uuid: string | undefined): string {
  return `ip=${loggedIp(ip)} account=${account} login_type=${loginType} uuid=${loggedSessionId(uuid)}`;
}

/**
 * Whose keys signed a login: the account's own alone, also those of an account it grants its
 * authority to, or `unknown` when the signing keys could not be read.
 */
export type LoginSigner = 'own' | 'granted' | 'unknown';

/** What a verified login was signed with */
export interface LoginSignature {
  keyType: string;
  signer: LoginSigner;
  /** The public keys that signed */
  signingKeys: readonly string[];
  /** The login transaction with its signatures in binary form, hex; none for a login that signed no transaction */
  signedTransaction?: string;
}

/** Well over the 250 characters or so of the transaction denser's sign-in builds; a client may pad its own */
const MAX_PRINTED_TRANSACTION = 1000;

/** The transaction as a LOGIN line shows it, base64url. Converted here, on the server: a browser's Buffer cannot */
function printedTransaction(binaryHex = ''): string {
  const printed = Buffer.from(binaryHex, 'hex').toString('base64url');
  return printed && printed.length <= MAX_PRINTED_TRANSACTION ? printed : NOT_PRINTED;
}

/**
 * Log a login event in structured plain-text format. `tx` is what the signature can be checked again
 * from at any later time: the signed transaction, whose public key `pubkey` names.
 * Called from the loginUser handler after session creation.
 */
export function logLoginEvent(
  ip: string | undefined,
  username: string,
  loginType: string,
  uuid: string,
  { keyType, signer, signingKeys, signedTransaction }: LoginSignature
) {
  const signature = `key=${keyType} signer=${signer} pubkey=${signingKeys.join(',') || NOT_PRINTED}`;
  console.log(`${eventFields(ip, username, loginType, uuid)} ${signature} tx=${printedTransaction(signedTransaction)} LOGIN`);
}

/**
 * Log a switch to another account of the session; both accounts are the session's own, each signed
 * in with its key. `username` is `n/a` for a switch to an account the session does not hold.
 */
export function logSwitchEvent(
  ip: string | undefined,
  username: string,
  loginType: string,
  uuid: string | undefined,
  from: string
) {
  console.log(`${eventFields(ip, username, loginType, uuid)} from=${from} SWITCH`);
}

/**
 * Log a logout event in structured plain-text format.
 * Called from the logoutUser handler before session destruction.
 */
export function logLogoutEvent(
  ip: string | undefined,
  username: string,
  loginType: string,
  uuid: string | undefined
) {
  console.log(`${eventFields(ip, username, loginType, uuid)} LOGOUT`);
}

/** A login that opened no session, its `username` and `loginType` as the client sent them */
export interface RefusedLogin {
  ip: string | undefined;
  username: unknown;
  loginType: unknown;
  uuid: string | undefined;
  status: number;
  /** Fixed text without spaces, nothing the client sent */
  reason: string;
}

/**
 * Log a refused login in the format of the login event. The account and the login type are printed
 * only when they have the form of one: people paste keys and passwords there.
 */
export function logLoginRefusedEvent({ ip, username, loginType, uuid, status, reason }: RefusedLogin) {
  const account = typeof username === 'string' && checkAccountNameFormat(username) === null ? username : NOT_PRINTED;
  const type = typeof loginType === 'string' && LOGIN_TYPES.has(loginType) ? loginType : NOT_PRINTED;
  console.log(`${eventFields(ip, account, type, uuid)} status=${status} reason=${reason} LOGIN_REFUSED`);
}
