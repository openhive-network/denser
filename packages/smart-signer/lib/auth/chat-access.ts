import type { User } from '@smart-signer/types/common';
import { chatEligibilityRules, isEligibleForChat } from '@smart-signer/lib/auth/chat-eligibility';
import { isSignInKeyCurrent } from '@smart-signer/lib/auth/sign-in-key';
import { getLogger } from '@hive/ui/lib/logging';
import { siteConfig } from '@hive/ui/config/site';

const logger = getLogger('app');

/**
 * Whether the server may sign `user`, the one of its session, in to the chat now: they may chat
 * (`isEligibleForChat`), and their account, read from an API node, still has the key they signed in
 * with. The routes of the chat window, the Matrix chat and the iframe integration and the OAuth
 * server's authorize ask this before they make a chat login. Not checked again is a sign-in with the key
 * of an account the user's authority is granted to (`grantedSignIn`): the session knows no key of the
 * user's own, and only the non-strict setting lets it chat.
 */
export async function mayOpenChat(user: User): Promise<boolean> {
  if (!isEligibleForChat(user, chatEligibilityRules(siteConfig))) return false;
  if (user.grantedSignIn || (await isSignInKeyCurrent(user))) return true;
  logger.warn('No chat for %s: their account is not known to have the key they signed in with', user.username);
  return false;
}
