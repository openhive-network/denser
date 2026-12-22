import type { NextApiRequest, NextApiResponse } from 'next';
import { getIronSession } from 'iron-session';
import { sessionOptions } from '@smart-signer/lib/session';
import type { IronSessionData } from '@smart-signer/types/common';
import {
  googleDriveTokensAfterExchange,
  type IGoogleDriveTokenRequest
} from '@smart-signer/lib/google-drive-token-request';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('google-drive-auth');

async function readSession(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<Pick<IGoogleDriveTokenRequest, 'user' | 'googleDriveTokens'>> {
  try {
    const session = await getIronSession<IronSessionData>(req, res, sessionOptions);
    return { user: session.user, googleDriveTokens: session.googleDriveTokens };
  } catch (error) {
    logger.error(error, 'Error reading the server session of a Google Drive token request');
    return { user: undefined, googleDriveTokens: undefined };
  }
}

/** What the Google Drive token routes check of `req` before they use the app's Google client */
export async function googleDriveTokenRequest(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<IGoogleDriveTokenRequest> {
  return { headers: req.headers, cookies: req.cookies, ...(await readSession(req, res)) };
}

/**
 * Records in the server session that a code exchange got `refreshToken` for the account
 * `req.body.username` names, for the refresh route to serve it to this session alone. A session
 * that is not saved is only logged: its refresh is then refused, and the signer asks Google again.
 */
export async function recordGoogleDriveRefreshToken(
  req: NextApiRequest,
  res: NextApiResponse,
  refreshToken: string | null | undefined
): Promise<void> {
  try {
    const session = await getIronSession<IronSessionData>(req, res, sessionOptions);
    const googleDriveTokens = googleDriveTokensAfterExchange(session.googleDriveTokens, req.body, refreshToken);
    if (!googleDriveTokens) return;
    session.googleDriveTokens = googleDriveTokens;
    await session.save();
  } catch (error) {
    logger.error(error, 'The refresh token of a Google Drive code exchange was not recorded in the session');
  }
}
