import { useEffect, useRef, useState } from 'react';
import { siteConfig } from '@ui/config/site';
import { CHAT_SIGN_IN_FAILED, originOf } from '@ui/config/chat';
import { Button } from '@ui/components/button';
import { appApiPath } from '@ui/lib/app-api-path';
import { ChatDrawer } from '@/blog/components/chat-drawer';
import { useFocusKeptFromFrame } from '@/blog/components/hooks/use-focus-kept-from-frame';
import { JoinChatDialog } from '@/blog/components/join-chat-dialog';
import { hasJoinedChat, rememberJoinedChat } from '@/blog/lib/joined-chat';
import { useTranslation } from '@/blog/i18n/client';

/**
 * The chat window of `username`. Nothing of the chat loads before they open it, and the first
 * opening in this browser asks whether they want to join: signing in to Rocket.Chat creates the
 * account of a user who has none there. The frame starts at this site's `/api/chat/window`, which
 * sends it on to Rocket.Chat signed in. It stays loaded while the drawer is closed, but not rendered:
 * Rocket.Chat focuses its message box once it has loaded, also in an `inert` frame, and what the user
 * types on the page would go there.
 */
export function ChatWindow({ username }: { username: string }) {
  const { t } = useTranslation('common_blog');
  const [open, setOpen] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useFocusKeptFromFrame(frameRef, isLoaded && !open);

  useEffect(() => {
    const onMessage = ({ source, origin, data }: MessageEvent) => {
      if (origin !== originOf(siteConfig.openhiveChatUri) || source !== frameRef.current?.contentWindow) return;
      if (data?.type === CHAT_SIGN_IN_FAILED) setHasFailed(true);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const show = () => {
    setIsLoaded(true);
    setOpen(true);
  };
  const toggle = (next: boolean) => {
    if (!next) setOpen(false);
    else if (hasJoinedChat(username)) show();
    else setIsAsking(true);
  };
  const join = () => {
    rememberJoinedChat(username);
    show();
  };

  return (
    <>
      <JoinChatDialog open={isAsking} setOpen={setIsAsking} username={username} onJoin={join} />
      <ChatDrawer open={open} setOpen={toggle} appUrl={siteConfig.openhiveChatUri}>
        {hasFailed ? (
          <div className="flex flex-col items-start gap-2 p-4 text-sm" role="alert">
            <p>{t('chat_widget.sign_in_failed')}</p>
            <Button size="sm" variant="outline" onClick={() => setHasFailed(false)}>
              {t('chat_widget.retry')}
            </Button>
          </div>
        ) : null}
        {isLoaded && !hasFailed ? (
          <iframe
            id="chat-iframe"
            ref={frameRef}
            src={appApiPath('/api/chat/window')}
            title={t('chat_widget.chat')}
            className={open ? 'w-full flex-1 border-0' : 'hidden'}
          />
        ) : null}
      </ChatDrawer>
    </>
  );
}
