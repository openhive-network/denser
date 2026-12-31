import type { NextRequest } from 'next/server';
import { getLogger } from '@ui/lib/logging';
import { loggedIp, loggedSessionId, NOT_PRINTED } from '@ui/lib/log-fields';
import { readSessionUser, SESSION_COOKIE } from '@smart-signer/lib/session-user';
import { getClientIp } from './common-utils';

const logger = getLogger('page-visit-logger');

/**
 * Log a page visit. The account is that of the server session, which only a verified login puts
 * there; `n/a` without one. Called from middleware on non-API, non-static page requests.
 */
export async function logPageVisit(req: NextRequest, pathname: string): Promise<void> {
  try {
    if (!pathname || typeof pathname !== 'string') return;
    if (shouldSkipPageVisitLogging(pathname)) return;

    const ip = loggedIp(getClientIp(req));
    const uid = loggedSessionId(req.cookies.get('session_uid')?.value);
    const user = await readSessionUser(req.cookies.get(SESSION_COOKIE)?.value);

    console.log(
      `ip=${ip} account=${user?.username ?? NOT_PRINTED} login_type=${user?.loginType ?? NOT_PRINTED} uuid=${uid} ${pathname}`
    );
  } catch (error) {
    logger.debug('Failed to log page visit: %o', error);
  }
}

/**
 * Check if page visit logging should be skipped
 */
function shouldSkipPageVisitLogging(pathname: string): boolean {
  if (pathname.startsWith('/api/')) return true;
  if (pathname.startsWith('/_next/') || pathname.startsWith('/__nextjs_')) return true;

  const staticFileExtensions = [
    '.js', '.css', '.ico', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp',
    '.txt', '.xml', '.json', '.woff', '.woff2', '.ttf', '.eot', '.map',
    '.pdf', '.zip', '.mp4', '.mp3', '.wav', '.wasm'
  ];
  if (staticFileExtensions.some((ext) => pathname.toLowerCase().endsWith(ext))) return true;
  if (pathname.startsWith('/static/') || pathname.startsWith('/assets/') || pathname.startsWith('/public/')) return true;

  return false;
}
