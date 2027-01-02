import { originOf } from '@hive/ui/config/chat';
import { configuredImagesEndpoint } from '@hive/ui/config/public-vars';
import { proxifyImageSrc } from '@hive/ui/lib/proxify-images';

// Default avatar hash from images.hive.blog (used when user has no profile_image)
const DEFAULT_AVATAR_HASH = 'DQmb2HNSGKN3pakguJ4ChCRjgkVuDN9WniFRPmrxoJ4sjR4';

/**
 * The `picture` userinfo gives for a Hive profile's picture, always an address on the images host,
 * since the chat server fetches it: one that is there already as it is, any other through the image
 * proxy, the default avatar without one. Profiles are free-form JSON on chain, so a value that is not
 * a string counts as none.
 */
export function oauthPicture(picture: unknown): string {
  const defaultAvatar = `${configuredImagesEndpoint}/${DEFAULT_AVATAR_HASH}`;
  if (typeof picture !== 'string') return defaultAvatar;
  const url = URL.canParse(picture) ? new URL(picture) : undefined;
  // Its host is what the parsed address says, not what the text starts with
  if (url && url.origin === originOf(configuredImagesEndpoint)) return url.href;
  return proxifyImageSrc(picture) || defaultAvatar;
}
