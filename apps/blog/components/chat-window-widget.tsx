import { useEffect, useRef, useState } from 'react';
import { siteConfig } from '@ui/config/site';
import { rocketChatSessionPageUrl } from '@ui/config/chat';
import { inIframe } from '@smart-signer/lib/utils';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { chatEligibilityRules, isEligibleForChat } from '@smart-signer/lib/auth/chat-eligibility';
import { ChatWindow } from '@/blog/components/chat-window';
import { hasJoinedChat } from '@/blog/lib/joined-chat';
import { useTranslation } from '@/blog/i18n/client';

const HIDDEN_FRAME_STYLE = { display: 'none' } as const;

/** The denser user the chat window is for, or empty for none: one the server signed in and who may chat */
function useChatWindowUser(): string {
  const { user } = useUserClient();
  const eligible =
    user.authenticateOnBackend && isEligibleForChat(user, chatEligibilityRules(siteConfig)) && !inIframe();
  return eligible ? user.username : '';
}

/**
 * Rocket.Chat in the chat drawer, signed in as the current user (`ChatWindow`).
 *
 * Rocket.Chat keeps its login in its own origin's storage: when the chat user signs out or another
 * account becomes current, the session page is loaded to end the login of the one before, unless
 * they never used the chat in this browser.
 */
const ChatWindowWidget = () => {
  const { t } = useTranslation('common_blog');
  const [ended, setEnded] = useState({ user: '', count: 0 });
  const previousUserRef = useRef('');
  const chatUser = useChatWindowUser();

  useEffect(() => {
    const previous = previousUserRef.current;
    previousUserRef.current = chatUser;
    if (!previous || previous === chatUser || !hasJoinedChat(previous)) return;
    setEnded(({ count }) => ({ user: previous, count: count + 1 }));
  }, [chatUser]);

  return (
    <>
      {ended.user ? (
        <iframe
          key={ended.count}
          src={rocketChatSessionPageUrl(siteConfig.openhiveChatUri, { end: ended.user })}
          title={t('chat_widget.chat')}
          style={HIDDEN_FRAME_STYLE}
          aria-hidden
          tabIndex={-1}
        />
      ) : null}
      {/* Keyed by the user: another user's window starts closed and signs in anew */}
      {chatUser ? <ChatWindow key={chatUser} username={chatUser} /> : null}
    </>
  );
};

export default ChatWindowWidget;
