import querystring from 'querystring';
import multihash from 'multihashes';
import { configuredImagesEndpoint } from '@hive/ui/config/public-vars';

const proxyBase = configuredImagesEndpoint;

interface ProxyOptions {
  [key: string]: string | number | undefined;
  format: string;
  mode: string;
  width?: number;
  height?: number;
}

export function extractPHash(url: string): string | null {
  if (url.startsWith(`${proxyBase}/p/`)) {
    const [hash] = url.split('/p/')[1].split('?');
    return hash.replace(/.webp/, '').replace(/.png/, '');
  }
  return null;
}

export function getLatestUrl(str: string): string {
  const [last] = [
    ...str
      .replace(/https?:\/\//g, '\n$&')
      .trim()
      .split('\n')
  ].reverse();
  return last;
}

/**
 * Longest image URL that is proxied. The proxy path is the base58 of the whole URL, which takes
 * quadratic time (seconds for tens of kilobytes); a longer URL is no real image and gets no src.
 */
export const MAX_PROXIED_IMAGE_URL_LENGTH = 2048;

// A rendered image asks for its proxy path once for its src and once per srcset width, so the
// last paths are kept: each image URL is encoded once. The oldest goes first when it is full.
const MAX_CACHED_PROXY_PATHS = 1000;
const proxyPaths = new Map<string, string>();

/** The base58 proxy path of `encodedUrl`, encoded once while it stays among the last ones asked for. */
function proxyPathOf(encodedUrl: string): string {
  const cached = proxyPaths.get(encodedUrl);
  if (cached !== undefined) return cached;
  // Use TextEncoder for browser compatibility instead of Buffer
  const path = multihash.toB58String(new TextEncoder().encode(encodedUrl));
  if (proxyPaths.size >= MAX_CACHED_PROXY_PATHS) {
    const oldest = proxyPaths.keys().next();
    if (!oldest.done) proxyPaths.delete(oldest.value);
  }
  proxyPaths.set(encodedUrl, path);
  return path;
}

/**
 * Encoder profile of the image proxy's WebP output (imagehoster's `enc`): 1 keeps a single-frame
 * PNG or GIF source lossless and encodes any other source lossy at q85 with smart subsampling.
 * The profile is part of the proxy's cache key, so a URL with it never reuses a profile-0 copy.
 * An IMAGES_ENDPOINT other than images.hive.blog must run an `enc`-aware imagehoster first: an
 * older one ignores the parameter, and its default output would be cached under these URLs.
 */
const WEBP_ENCODER_PROFILE = 1;

export function proxifyImageSrc(url?: string, width = 0, height = 0, format = 'match', token?: string) {
  if (!url || typeof url !== 'string') {
    return '';
  }

  // A string with whitespace is a candidate list (`proxied, https://other 2x`), not one URL:
  // passed through, it would put the unproxied candidates in a srcset or preload.
  const isSingleUrl = !/\s/.test(url);

  // Skip already-proxified URLs (ones that already have /p/ hash format)
  if (isSingleUrl && url.startsWith(`${proxyBase}/p/`)) {
    return url; // Return as-is, already proxified
  }

  if (
    isSingleUrl &&
    url.indexOf('https://steemitimages.com/') === 0 &&
    url.indexOf('https://steemitimages.com/D') !== 0
  ) {
    let result = url.replace('https://steemitimages.com', proxyBase);
    if (token) {
      result += (result.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token);
    }
    return result;
  }

  // For other external images (including ecency), use the /p/hash system
  // Note: ecency's /p/ hash format is incompatible with hive.blog's, so we
  // must encode the full URL rather than doing a simple domain replacement
  const realUrl = getLatestUrl(url);
  // Handle spaces in malformed URLs (blockchain URLs are already percent-encoded;
  // encodeURI() was double-encoding %XX sequences, breaking URLs with %2F etc.)
  const encodedUrl = realUrl.replace(/ /g, '%20');
  const pHash = extractPHash(encodedUrl);

  // Resizing a GIF keeps only its first frame: a GIF kept in its own format is not resized, so
  // its animation survives. Asking for another format (WebP) already means a still frame.
  const keepsAnimation = format === 'match' && /\.gif($|\?)/i.test(realUrl);

  const options: ProxyOptions = {
    format,
    mode: 'fit'
  };

  if (!keepsAnimation && width > 0) {
    options.width = width;
  }

  if (!keepsAnimation && height > 0) {
    options.height = height;
  }

  if (format === 'webp') {
    options.enc = WEBP_ENCODER_PROFILE;
  }

  const qs = querystring.stringify(options);
  const tokenSuffix = token ? '&token=' + encodeURIComponent(token) : '';

  // The hash is re-used only when it is one (base58); other text after /p/ is encoded like any URL
  if (pHash && /^[1-9A-HJ-NP-Za-km-z]+$/.test(pHash)) {
    // Don't add .png extension for Hive images, let the image hoster decide
    return `${proxyBase}/p/${pHash}?${qs}${tokenSuffix}`;
  }

  if (encodedUrl.length > MAX_PROXIED_IMAGE_URL_LENGTH) {
    return '';
  }

  return `${proxyBase}/p/${proxyPathOf(encodedUrl)}?${qs}${tokenSuffix}`;
}
