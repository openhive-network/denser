import type { NextApiRequest, NextApiResponse } from 'next';
import { getGoogleDriveOAuth2Client } from '@/wallet/lib/google-drive-client';
import { googleDriveTokenRequest, recordGoogleDriveRefreshToken } from '@/wallet/lib/google-drive-token-request';
import { googleDriveCodeExchangeRefusal } from '@smart-signer/lib/google-drive-token-request';
import { getLogger } from '@ui/lib/logging';
import { googleDriveCallbackUri, googleDriveServerOrigin } from '@smart-signer/lib/google-drive-urls';

const logger = getLogger('google-drive-auth');

type ResponseData = {
  accessToken?: string;
  refreshToken?: string;
  error?: string;
};

/**
 * Proxy endpoint for google drive authentication
 * Usage: POST /api/google-drive/auth
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseData>
) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const refusal = await googleDriveCodeExchangeRefusal(await googleDriveTokenRequest(req, res));
  if (refusal) {
    logger.info('Refused Google Drive code exchange: %s', refusal);
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const code = req.body['code'];

    if (!code || typeof code !== 'string') {
      logger.debug('Received invalid Google Drive code format');
      return res.status(400).json({ error: 'Invalid code format' });
    }

    // If the client signals redirect mode was used, reconstruct the callback
    // URI server-side (never trust a client-provided value), on the canonical
    // site domain rather than the request Host header (#924).
    const forwardedProto = req.headers['x-forwarded-proto'];
    const callbackUri = req.body['redirectUri']
      ? googleDriveCallbackUri(
          googleDriveServerOrigin(process.env.REACT_APP_SITE_DOMAIN, {
            host: req.headers['host'],
            forwardedProto: Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto
          })
        )
      : undefined;

    const oauth2Client = getGoogleDriveOAuth2Client(callbackUri);

    // Exchange authorization code for access and refresh tokens
    const { tokens } = await oauth2Client.getToken(code);

    // Tokens consists of: access_token, refresh_token (only on first login), scope, expiry_date
    oauth2Client.setCredentials(tokens);
    await recordGoogleDriveRefreshToken(req, res, tokens.refresh_token);

    return res.status(200).json({
      accessToken: tokens.access_token!,
      refreshToken: tokens.refresh_token!, // May be undefined if the user logged in before and did not revoke consent
    });
  } catch (error) {
    logger.error('Error exchanging code for tokens: %s', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'Internal server error' });
  }
}
