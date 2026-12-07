import { sitePath } from '../../../lib/site-path.ts';

/**
 * The link target of a notification's API `url` ("@author/permlink", "c/hive-123/..." for a
 * community feed, shown as its trending page); "#" when the url would not stay on this site.
 */
export const notificationHref = (url: string): string =>
  sitePath(`/${url.startsWith('c') ? url.replace('c', 'trending') : url}`);
