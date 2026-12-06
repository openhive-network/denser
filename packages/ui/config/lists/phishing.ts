import goodDomainList from './good-domains.ts';

// Host matching as in the renderer (packages/renderer/src/security/Phishing.ts), which this package
// does not depend on: compare the host the browser will open, never the URL text.

/** `host` without trailing dots. A loop, not /\.+$/: that expression takes quadratic time on a long run of dots. */
const stripTrailingDots = (host: string): string => {
  let end = host.length;
  while (end > 0 && host.charCodeAt(end - 1) === 0x2e) {
    end--;
  }
  return host.slice(0, end);
};

/** Host the browser opens for an absolute URL (lowercase, IDNA, no trailing dot), or null. */
const urlHost = (url: string): string | null => {
  try {
    return stripTrailingDots(new URL(url).hostname.toLowerCase());
  } catch {
    return null;
  }
};

const goodDomains = new Set(
  goodDomainList.map((domain) => urlHost(`https://${domain.trim()}/`)).filter((host): host is string => !!host)
);

/** Is the host one of the domains, or a subdomain of one of them? */
const hostInList = (host: string, domains: ReadonlySet<string>): boolean => {
  let candidate = host;
  while (candidate) {
    if (domains.has(candidate)) return true;
    const dot = candidate.indexOf('.');
    if (dot === -1) return false;
    candidate = candidate.slice(dot + 1);
  }
  return false;
};

/**
 * May this absolute URL open without the "you are leaving" dialog?
 * "https://hive.blog.evil.com" and "https://hive.blog@evil.com" are not hive.blog.
 */
export const isUrlWhitelisted = (url: string): boolean => {
  const host = urlHost(url);
  return host !== null && hostInList(host, goodDomains);
};
