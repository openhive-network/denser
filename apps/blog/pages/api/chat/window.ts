import { getIronSession } from 'iron-session';
import { apiHandler } from '@smart-signer/lib/api';
import { chatEligibilityRules } from '@smart-signer/lib/auth/chat-eligibility';
import { hasKnownLoginType } from '@smart-signer/lib/auth/known-login-type';
import { ROCKET_CHAT_CLIENT_ID, TOKEN_LIFETIME } from '@smart-signer/lib/oauth/config';
import { createAccessToken } from '@smart-signer/lib/oauth/jwt-utils';
import { sessionOptions } from '@smart-signer/lib/session';
import type { IronSessionData } from '@smart-signer/types/common';
import { siteConfig } from '@hive/ui/config/site';
import { chatWindowHandler } from '@/blog/lib/chat-window-route';

export default apiHandler({
  GET: chatWindowHandler({
    enabled: siteConfig.openhiveChatWindowEnable && siteConfig.chatProvider === 'rocketchat',
    chatUrl: siteConfig.openhiveChatUri,
    eligibility: chatEligibilityRules(siteConfig),
    sessionUser: async (req, res) => (await getIronSession<IronSessionData>(req, res, sessionOptions)).user,
    hasKnownLoginType,
    createPass: (username) =>
      createAccessToken(siteConfig.url, username, ROCKET_CHAT_CLIENT_ID, 'profile', TOKEN_LIFETIME.CHAT_WINDOW_PASS)
  })
});
