/**
 * Permanent redirects of the URLs condenser served that an app answers at another path, and the
 * rules that keep each Location on an address the deployment configured: the app's own site
 * (`REACT_APP_SITE_DOMAIN`) or the other app's (`REACT_APP_WALLET_ENDPOINT`, `REACT_APP_BLOG_DOMAIN`),
 * never on a host taken from the request.
 */

/** Where a legacy URL now lives: a path of this app, or of the other app at its configured address. */
export interface ILegacyRedirectTarget {
  /** The path in the target app, without its base path, starting with `/`. */
  path: string;
  /**
   * The other app's address (an absolute URL, or a path when both apps share an origin), for a
   * cross-app redirect; absent for a path of this app.
   */
  otherApp?: string;
}

/** The redirect of the path a request has in the app (without the base path), or null for none. */
export type LegacyRedirect = (pathInApp: string) => ILegacyRedirectTarget | null;

/** The deployment settings a Location is built from. */
export interface ILegacyRedirectConfig {
  /** REACT_APP_SITE_DOMAIN: the public site URL; only its origin is used. */
  siteDomain?: string;
  /** NEXT_PUBLIC_BASE_PATH: the base path this app is served under. */
  basePath?: string;
}

export const LEGACY_REDIRECT_STATUS = 308;

// Browsers drop tabs and newlines from a URL, so `/\t/evil.example` would reach them as `//evil.example`.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function isOneSlashPath(path: string): boolean {
  return /^\/[^/\\]/.test(path) && !CONTROL_CHARACTERS.test(path);
}

/**
 * Whether a redirect path stays on the origin it is resolved on: it starts with exactly one `/`
 * followed by a character other than `/` and `\`, and has no control characters, both as given
 * and percent-decoded. A path that does not decode is not safe.
 */
export function isSafeRedirectPath(path: string): boolean {
  if (!isOneSlashPath(path)) return false;
  try {
    return isOneSlashPath(decodeURIComponent(path));
  } catch {
    return false;
  }
}

/** A path segment lower-cased into a valid name. */
export interface ILowerCasedSegment {
  /** The decoded, lower-cased segment. */
  value: string;
  /** Whether it differs from the decoded segment, i.e. the URL is not already canonical. */
  changed: boolean;
}

/**
 * The lower-cased form of a URL path segment (percent-decoded first) when it passes `isValid`,
 * else null (also for a segment that does not decode).
 */
export function lowerCasedSegment(segment: string, isValid: (value: string) => boolean): ILowerCasedSegment | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return null;
  }
  const value = decoded.toLowerCase();
  return isValid(value) ? { value, changed: value !== decoded } : null;
}

/** Whether a path segment is an account one: `@account`, or `%40account`. */
export function isAccountSegment(segment: string): boolean {
  return segment.startsWith('@') || segment.slice(0, 3).toUpperCase() === '%40';
}

/** `lowerCasedSegment` of the account of an `@account` (or `%40account`) segment; null for another segment. */
export function lowerCasedAccountSegment(
  segment: string,
  isValid: (account: string) => boolean
): ILowerCasedSegment | null {
  if (!isAccountSegment(segment)) return null;
  return lowerCasedSegment(segment.slice(segment.startsWith('@') ? 1 : 3), isValid);
}

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

function configuredOrigin(siteDomain: string | undefined): string | undefined {
  if (!siteDomain) return undefined;
  try {
    return new URL(siteDomain).origin;
  } catch {
    return undefined;
  }
}

/** A path on the configured site: absolute on its origin, or relative when no site domain is set. */
function onSite(path: string, siteDomain: string | undefined): string | null {
  if (!isSafeRedirectPath(path)) return null;
  const origin = configuredOrigin(siteDomain);
  return origin ? new URL(path, origin).toString() : path;
}

function otherAppLocation(otherApp: string, path: string, siteDomain: string | undefined): string | null {
  if (otherApp.startsWith('/')) return onSite(`${trimTrailingSlashes(otherApp)}${path}`, siteDomain);
  let base: URL;
  try {
    base = new URL(otherApp);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
  const fullPath = `${trimTrailingSlashes(base.pathname)}${path}`;
  return isSafeRedirectPath(fullPath) ? new URL(fullPath, base.origin).toString() : null;
}

/**
 * The Location of a legacy redirect with the request's query string (`search`, with its `?`), or
 * null when it would not be safe (see `isSafeRedirectPath`) or the other app's address is no URL.
 */
export function legacyRedirectLocation(
  target: ILegacyRedirectTarget,
  search: string,
  config: ILegacyRedirectConfig
): string | null {
  if (!isSafeRedirectPath(target.path)) return null;
  const location =
    target.otherApp === undefined
      ? onSite(`${trimTrailingSlashes(config.basePath ?? '')}${target.path}`, config.siteDomain)
      : otherAppLocation(target.otherApp, target.path, config.siteDomain);
  return location === null ? null : `${location}${search}`;
}
