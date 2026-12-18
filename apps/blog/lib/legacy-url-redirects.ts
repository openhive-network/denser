import {
  isAccountSegment,
  lowerCasedAccountSegment,
  lowerCasedSegment,
  type ILegacyRedirectTarget
} from '@hive/middleware/lib/legacy-redirects';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';
import { isValidTagFormat } from '@transaction/lib/validation/format/tag';
import { isLiteDid } from '@/blog/features/lite-account/lite-did';

/**
 * The blog's redirects of the URLs condenser served that it answers at another path (#2026's
 * decision table). Only account and tag segments are lower-cased, and only into a valid name; a
 * URL already in its canonical form gets none, so no redirect loops.
 */

/** The deployment settings the blog's redirects read. */
export interface IBlogLegacyRedirectConfig {
  /** REACT_APP_WALLET_ENDPOINT: the wallet's address; without it `/~witnesses` is not redirected. */
  walletEndpoint?: string;
}

const SORTS = new Set(['trending', 'hot', 'created', 'payout', 'muted']);
const ALIASES = new Map([
  ['/login.html', '/login'],
  ['/recent', '/created']
]);
// condenser's profile page, the blog's `/@account`; it wins over a post with that permlink
const CONDENSER_BLOG_TAB = 'blog';

// The format check of isHiveAccountNameValid, without its wasm: the proxy runs on every request.
function isPostAuthor(name: string): boolean {
  return isLiteDid(name) || (!name.startsWith('did:') && checkAccountNameFormat(name) === null);
}

/** `/@User[/...]`: the account lower-cased; condenser's `/@user/blog` is the profile page. */
function accountPath([first, ...rest]: string[]): ILegacyRedirectTarget | null {
  const account = lowerCasedAccountSegment(first, isPostAuthor);
  if (account === null) return null;
  if (rest.length === 1 && rest[0] === CONDENSER_BLOG_TAB) return { path: `/@${account.value}` };
  return account.changed ? { path: ['', `@${account.value}`, ...rest].join('/') } : null;
}

/** `/<cat>/@User/<permlink>`: category and account lower-cased, the permlink as it is. */
function postPath([category, author, permlink]: string[]): ILegacyRedirectTarget | null {
  const tag = lowerCasedSegment(category, isValidTagFormat);
  const account = lowerCasedAccountSegment(author, isPostAuthor);
  if (tag === null || account === null || !(tag.changed || account.changed)) return null;
  return { path: `/${tag.value}/@${account.value}/${permlink}` };
}

/** `/<sort>/Tag` and condenser's `/recent/<tag>`: the tag lower-cased, `/recent` as `/created`. */
function sortPath([sort, tagSegment]: string[]): ILegacyRedirectTarget | null {
  const isRecent = sort === 'recent';
  if (!isRecent && !SORTS.has(sort)) return null;
  const tag = lowerCasedSegment(tagSegment, isValidTagFormat);
  if (tag === null || !(isRecent || tag.changed)) return null;
  return { path: `/${isRecent ? 'created' : sort}/${tag.value}` };
}

/** The blog's redirect of a path in the app (without the base path), or null for none. */
export function blogLegacyRedirect(pathInApp: string, config: IBlogLegacyRedirectConfig): ILegacyRedirectTarget | null {
  const alias = ALIASES.get(pathInApp);
  if (alias) return { path: alias };
  if (pathInApp === '/~witnesses') {
    return config.walletEndpoint ? { path: pathInApp, otherApp: config.walletEndpoint } : null;
  }

  const segments = pathInApp.split('/').slice(1);
  if (!pathInApp.startsWith('/') || segments.some((segment) => segment === '')) return null;
  if (isAccountSegment(segments[0])) return accountPath(segments);
  if (segments.length === 3 && isAccountSegment(segments[1])) return postPath(segments);
  if (segments.length === 2) return sortPath(segments);
  return null;
}
