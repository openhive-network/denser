import { getStorageItem, setStorageItem, StorageTTL } from '@ui/lib/storage-with-ttl';

const joinedChatKey = (username: string): string => `chat-joined-${username}`;

/** Whether `username` agreed to join the chat in this browser */
export function hasJoinedChat(username: string): boolean {
  return getStorageItem<boolean>(joinedChatKey(username)) === true;
}

export function rememberJoinedChat(username: string): void {
  setStorageItem(joinedChatKey(username), true, StorageTTL.PERMANENT);
}
