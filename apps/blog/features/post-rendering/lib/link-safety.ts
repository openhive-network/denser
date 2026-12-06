import { configuredSiteDomain, configuredImagesEndpoint } from '@hive/ui/config/public-vars';

// Build a set of trusted origins for link safety checks.
// Uses URL.origin comparison instead of string prefix matching to prevent
// subdomain spoofing (e.g. "images.hive.blog.evil.com" matching "images.hive.blog").
const safeOrigins = new Set(
  [configuredImagesEndpoint, configuredSiteDomain]
    .filter(Boolean)
    .map((domain) => {
      try {
        return new URL(domain).origin;
      } catch {
        return null;
      }
    })
    .filter((o): o is string => o !== null)
);

// Stands for this site when a relative link is resolved.
const SITE_PLACEHOLDER_ORIGIN = 'https://site.invalid';

/** Whether a body link stays on this site: the renderer marks every other link as external. */
export function isLinkSafe(url: string): boolean {
  try {
    // Resolved the way a browser does it: "/\host/path" and "/<tab>/host/path" begin with one slash
    // and still leave the site.
    const { origin } = new URL(url, SITE_PLACEHOLDER_ORIGIN);
    return origin === SITE_PLACEHOLDER_ORIGIN || safeOrigins.has(origin);
  } catch {
    return false;
  }
}
