'use client';

import dynamic from 'next/dynamic';
import { siteConfig } from '@ui/config/site';
import RocketChatWidget from '@/blog/components/rocket-chat-widget';

// Chunks of their own: they render nothing until the client knows the user, and each is for one
// configuration
const ChatWindowWidget = dynamic(() => import('@/blog/components/chat-window-widget'), { ssr: false });
const MatrixChatWidget = dynamic(() => import('@/blog/components/matrix-chat-widget'), { ssr: false });
const MatrixNativeChatWidget = dynamic(() => import('@/blog/components/matrix-native-chat-widget'), { ssr: false });

/** The chat widget of the configured chat server, and for Matrix of the configured client. */
const ChatWidget = () => {
  if (siteConfig.chatProvider !== 'matrix') {
    return siteConfig.openhiveChatWindowEnable ? <ChatWindowWidget /> : <RocketChatWidget />;
  }
  return siteConfig.matrixChat.client === 'element' ? <MatrixChatWidget /> : <MatrixNativeChatWidget />;
};

export default ChatWidget;
