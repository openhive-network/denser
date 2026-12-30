import { isIP } from 'node:net';
import type { NextApiRequest } from 'next';
import { LoginType } from '@smart-signer/types/common';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOGIN_TYPES: ReadonlySet<unknown> = new Set(Object.values(LoginType));

const UNKNOWN_IP = 'unknown';
/** Printed for a value that is missing or has not its field's form; no account can have this name */
const NOT_PRINTED = 'n/a';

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
  const address = ip && isIP(ip) ? ip : UNKNOWN_IP;
  const sessionId = uuid && UUID_PATTERN.test(uuid) ? uuid : NOT_PRINTED;
  return `ip=${address} account=${account} login_type=${loginType} uuid=${sessionId}`;
}

/**
 * Log a login event in structured plain-text format.
 * Called from the loginUser handler after session creation.
 */
export function logLoginEvent(
  ip: string | undefined,
  username: string,
  loginType: string,
  uuid: string
) {
  console.log(`${eventFields(ip, username, loginType, uuid)} LOGIN`);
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
