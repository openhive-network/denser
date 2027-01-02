export interface ChatEligibilityRules {
  allowNonStrictLogin: boolean;
  /** Usernames that may chat; empty lets everyone */
  allowedUsers: string[];
}

/** The settings of the site config the chat rules come from */
interface ChatEligibilitySettings {
  openhiveChatAllowNonStrictLogin: boolean;
  openhiveChatAllowedUsers: string[];
}

interface ChatCandidate {
  isLoggedIn: boolean;
  strict: boolean;
  username: string;
}

/** The chat rules `settings` (the site config) set: OPENHIVE_CHAT_ALLOW_NON_STRICT_LOGIN and OPENHIVE_CHAT_ALLOWED_USERS */
export function chatEligibilityRules(settings: ChatEligibilitySettings): ChatEligibilityRules {
  return {
    allowNonStrictLogin: settings.openhiveChatAllowNonStrictLogin,
    allowedUsers: settings.openhiveChatAllowedUsers
  };
}

/**
 * Whether `user` may chat, whichever chat server it uses: the widgets offer chat by it. The server
 * asks `mayOpenChat`, which also looks at the sign-in key, before it signs a session's user in there.
 */
export function isEligibleForChat(user: ChatCandidate, rules: ChatEligibilityRules): boolean {
  return (
    user.isLoggedIn &&
    (user.strict || rules.allowNonStrictLogin) &&
    (rules.allowedUsers.length === 0 || rules.allowedUsers.includes(user.username))
  );
}
