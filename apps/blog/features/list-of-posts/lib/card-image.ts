import type { Entry } from '@hive/common-hiveio-packages/wax';
import { getUserAvatarUrl } from '@ui/lib/avatar-utils';
import dmcaUserList from '@ui/config/lists/dmca-user-list';
import imageUserBlocklist from '@ui/config/lists/image-user-blocklist';
import compromisedAccounts from '@ui/config/lists/compromised-accounts';
import userIllegalContent from '@ui/config/lists/user-illegal-content';
import gdprUserList from '@ui/config/lists/gdpr-user-list';
import { customEndsWith } from '@/blog/lib/ends-with';
import {
  extractPictureFromPostBody,
  extractUrlsFromJsonString,
  extractYouTubeVideoIds
} from '@/blog/lib/utils';
import { findImgTagSrc } from '@/blog/lib/body-image-url';
import type { TrimmedEntry, CardEntry } from './card-entry';
import { proxifyCardImage } from './card-image-src';
import { firstMarkdownImageTarget } from './markdown-image';

// The first feed images are the LCP candidates, so they must not wait for lazy-loading.
export const PRIORITY_IMAGE_COUNT = 2;

export function find_first_img(post: Entry) {
  try {
    if (
      post.json_metadata.links &&
      post.json_metadata.links[0] &&
      customEndsWith(post.json_metadata.links[0].slice(0, post.json_metadata.links[0].length - 1), [
        'png',
        'webp',
        'jpeg',
        'jpg'
      ])
    ) {
      return proxifyCardImage(post.json_metadata.links[0].slice(0, post.json_metadata.links[0].length - 1));
    }
    if (post.original_entry && post.original_entry.json_metadata.images) {
      if (isAuthorImageRestricted(post.original_entry.author)) return '';
      return proxifyCardImage(post.original_entry.json_metadata.images[0]);
    }
    if (post.original_entry && post.original_entry.json_metadata.image) {
      if (isAuthorImageRestricted(post.original_entry.author)) return '';
      return proxifyCardImage(post.original_entry.json_metadata.image[0]);
    }
    if (post.json_metadata.image && post.json_metadata.image[0]) {
      if (post.json_metadata.image[0].includes('youtu-')) {
        return proxifyCardImage(`https://img.youtube.com/vi/${post.json_metadata.image[0].slice(6)}/0.jpg`);
      }
      return proxifyCardImage(post.json_metadata.image[0]);
    }
    const firstImageTarget = firstMarkdownImageTarget(post.body);
    if (firstImageTarget) {
      return proxifyCardImage(firstImageTarget);
    }
    if (post.json_metadata.images && post.json_metadata.images[0]) {
      return proxifyCardImage(post.json_metadata.images[0]);
    }
    if (post.json_metadata.flow?.pictures && post.json_metadata.flow?.pictures[0]) {
      return proxifyCardImage(post.json_metadata.flow?.pictures[0].url);
    }
    const youtube_id = extractYouTubeVideoIds(extractUrlsFromJsonString(post.body));
    if (youtube_id[0]) {
      return proxifyCardImage(`https://img.youtube.com/vi/${youtube_id[0]}/0.jpg`);
    }
    if (Array.isArray(post.json_metadata?.tags) && post.json_metadata.tags.includes('nsfw')) {
      return proxifyCardImage(getUserAvatarUrl(post.author, 'small'));
    }
    const pictures_extracted = extractPictureFromPostBody(extractUrlsFromJsonString(post.body));
    if (pictures_extracted[0]) {
      return proxifyCardImage(pictures_extracted[0]);
    }
    const regex_for_peakd = /https:\/\/files\.peakd\.com\/[^\s]+\.jpg/;
    const peakd_img = post.body.match(regex_for_peakd);
    if (peakd_img !== null) {
      return proxifyCardImage(peakd_img[0]);
    }
    const imgTagSrc = findImgTagSrc(post.body);
    if (imgTagSrc) {
      return proxifyCardImage(imgTagSrc);
    }
    // Last fallback: use user profile image if available, otherwise use avatar
    if (!post.title.includes('RE: ') && post.depth === 0) {
      return getUserAvatarUrl(post.author, 'large');
    }
    return '';
  } catch (e) {
    console.error('Error in find_first_img:', e);
    return '';
  }
}

function isAuthorImageRestricted(author: string): boolean {
  return (
    dmcaUserList.includes(author) ||
    imageUserBlocklist.includes(author) ||
    compromisedAccounts.includes(author) ||
    userIllegalContent.includes(author)
  );
}

/**
 * Whether the post's author or blacklist status hides its card image for every viewer. A cross-post
 * whose image comes from a restricted original has none to hide: `find_first_img` leaves it out.
 */
export function isCardImageRestricted(post: TrimmedEntry): boolean {
  return post.blacklists.length > 0 || isAuthorImageRestricted(post.author);
}

/** Whether the card is grayed: its post, or the original a cross-post shares, is muted. */
export function isCardGray(post: TrimmedEntry): boolean {
  return Boolean(post.stats?.gray || post.original_entry?.stats?.gray);
}

function isNsfw(post: TrimmedEntry): boolean {
  return Array.isArray(post.json_metadata?.tags) && post.json_metadata.tags.includes('nsfw');
}

/**
 * Returns the image of the first leading feed card that server-renders one, or '' if none does.
 *
 * Mirrors PostList/PostListItem: nsfw cards start in "warn" (no image) and gray cards
 * hide theirs, so neither is a visible LCP candidate.
 */
export function findFirstVisibleCardImage(entries: CardEntry[]): string {
  const leadingCards = entries.filter((post) => post?.author && post.permlink).slice(0, PRIORITY_IMAGE_COUNT);
  for (const post of leadingCards) {
    if (gdprUserList.includes(post.author) || isNsfw(post) || isCardGray(post) || isCardImageRestricted(post)) {
      continue;
    }
    if (post.cardImage) return post.cardImage;
  }
  return '';
}
