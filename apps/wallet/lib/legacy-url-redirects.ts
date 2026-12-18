import { lowerCasedAccountSegment, type ILegacyRedirectTarget } from '@hive/middleware/lib/legacy-redirects';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';

/**
 * The wallet's redirects of the URLs condenser's wallet served that denser answers elsewhere
 * (#2026's decision table): pages the blog serves, and account segments lower-cased into a valid
 * name. A URL already in its canonical form gets none, so no redirect loops.
 */

/** The deployment settings the wallet's redirects read. */
export interface IWalletLegacyRedirectConfig {
  /** REACT_APP_BLOG_DOMAIN: the blog's address; without it nothing is redirected to the blog. */
  blogDomain?: string;
}

const BLOG_PAGES = new Set(['/faq.html', '/tos.html', '/privacy.html']);
const BLOG_ACCOUNT_TAB = 'settings';

// The format check of isHiveAccountNameValid, without its wasm: the proxy runs on every request.
function isAccountName(name: string): boolean {
  return checkAccountNameFormat(name) === null;
}

/** The wallet's redirect of a path in the app (without the base path), or null for none. */
export function walletLegacyRedirect(
  pathInApp: string,
  config: IWalletLegacyRedirectConfig
): ILegacyRedirectTarget | null {
  if (BLOG_PAGES.has(pathInApp)) return config.blogDomain ? { path: pathInApp, otherApp: config.blogDomain } : null;

  const [first, ...rest] = pathInApp.split('/').slice(1);
  if (!pathInApp.startsWith('/') || [first, ...rest].some((segment) => segment === '')) return null;
  const account = lowerCasedAccountSegment(first, isAccountName);
  if (account === null) return null;

  if (rest.length === 1 && rest[0] === BLOG_ACCOUNT_TAB) {
    return config.blogDomain ? { path: `/@${account.value}/${BLOG_ACCOUNT_TAB}`, otherApp: config.blogDomain } : null;
  }
  return account.changed ? { path: ['', `@${account.value}`, ...rest].join('/') } : null;
}
