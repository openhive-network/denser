import type { IncomingHttpHeaders } from 'http';
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next';
import type { User } from '@smart-signer/types/common';
import { isEligibleForChat, type ChatEligibilityRules } from '@smart-signer/lib/auth/chat-eligibility';
import { rocketChatSessionPageUrl } from '@hive/ui/config/chat';

export interface ChatWindowRouteSettings {
  /** Whether the chat window is in use */
  enabled: boolean;
  /** Rocket.Chat's address */
  chatUrl: string;
  eligibility: ChatEligibilityRules;
  /** The signed-in user of the request's server session, if any */
  sessionUser: (req: NextApiRequest, res: NextApiResponse) => Promise<User | undefined>;
  /** Whether the app still has the sign-in method of `user` */
  hasKnownLoginType: (user: User) => boolean;
  /** A short-lived access token with which Rocket.Chat signs `username` in */
  createPass: (username: string) => string;
}

/** Whether the browser loads the answer into a frame of one of this site's pages; no script can set these headers */
function isOwnFrame(headers: IncomingHttpHeaders): boolean {
  return headers['sec-fetch-dest'] === 'iframe' && headers['sec-fetch-site'] === 'same-origin';
}

/**
 * `GET /api/chat/window`: where the chat window's iframe starts. Sends it on to the session page on
 * Rocket.Chat's origin with a pass for the user the server signed in, which the page around the
 * frame can read neither here nor there. Only a frame of this site gets a pass: any other request,
 * so also one of a script, gets `403`. Without a user who may chat, or from a browser too old to
 * say what it loads the answer into, the frame is sent on without a pass, and the session page
 * tells the chat window so. `404` unless the chat window is in use. Never cached.
 */
export function chatWindowHandler(settings: ChatWindowRouteSettings): NextApiHandler {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!settings.enabled) {
      res.status(404).json({ error: 'The chat window is not in use' });
      return;
    }
    const refuse = () => res.redirect(302, rocketChatSessionPageUrl(settings.chatUrl, { failed: 'yes' }));
    if (!req.headers['sec-fetch-dest']) {
      refuse();
      return;
    }
    if (!isOwnFrame(req.headers)) {
      res.status(403).json({ error: 'Not a frame of this site' });
      return;
    }
    const user = await settings.sessionUser(req, res);
    const mayChat =
      user?.authenticateOnBackend && settings.hasKnownLoginType(user) && isEligibleForChat(user, settings.eligibility);
    if (!mayChat) {
      refuse();
      return;
    }
    const pass = settings.createPass(user.username);
    res.redirect(302, rocketChatSessionPageUrl(settings.chatUrl, { user: user.username, pass }));
  };
}
