import { DefaultRenderer, TablePlugin, InstagramResizePlugin, TwitterMessageResizePlugin } from '@hive/renderer';
import { proxifyImageSrc } from '@ui/lib/proxify-images';

import imageUserBlocklist from '@hive/ui/config/lists/image-user-blocklist';
import compromisedAccounts from '@hive/ui/config/lists/compromised-accounts';

import { configuredSiteDomain, configuredImagesEndpoint } from '@hive/ui/config/public-vars';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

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

function isLinkSafe(url: string): boolean {
  try {
    // Resolved the way a browser does it: "/\host/path" and "/<tab>/host/path" begin with one slash
    // and still leave the site.
    const { origin } = new URL(url, SITE_PLACEHOLDER_ORIGIN);
    return origin === SITE_PLACEHOLDER_ORIGIN || safeOrigins.has(origin);
  } catch {
    return false;
  }
}

const renderDefaultOptions = {
  baseUrl: configuredSiteDomain,
  breaks: false,
  skipSanitization: false,
  allowInsecureScriptTags: false,
  addNofollowToLinks: true,
  addTargetBlankToLinks: true,
  cssClassForInternalLinks: '',
  cssClassForExternalLinks: 'link-external',
  doNotShowImages: false,
  ipfsPrefix: '',
  assetsWidth: 640,
  assetsHeight: 480,
  // Note: Instagram and Twitter/X both use iframe-only resize (postMessage) - no
  // third-party widgets.js runs in our origin (issue #934); the platform.twitter.com
  // iframe renders the tweet on its own and posts its height.
  plugins: [new TablePlugin(), new InstagramResizePlugin(), new TwitterMessageResizePlugin()],
  imageProxyFn: (url: string) => proxifyImageSrc(url, 1536, 0),
  usertagUrlFn: (account: string) => (basePath ? `${basePath}/@${account}` : `/@${account}`),
  hashtagUrlFn: (hashtag: string) => (basePath ? `${basePath}/trending/${hashtag}` : `/trending/${hashtag}`),
  isLinkSafeFn: (url: string) => isLinkSafe(url),
  addExternalCssClassToMatchingLinksFn: (url: string) => !isLinkSafe(url)
};

const rendererRegular = new DefaultRenderer(renderDefaultOptions);

const rendererNoImages = new DefaultRenderer({
  ...renderDefaultOptions,
  doNotShowImages: true
});

// Compromised accounts: no images, every link as plain text.
const rendererCompromised = new DefaultRenderer({
  ...renderDefaultOptions,
  doNotShowImages: true,
  doNotShowLinks: true
});

export function getRenderer(author: string = ''): DefaultRenderer {
  if (!!author && compromisedAccounts.includes(author)) {
    return rendererCompromised;
  }
  if (!!author && imageUserBlocklist.includes(author)) {
    return rendererNoImages;
  } else {
    return rendererRegular;
  }
}

/**
 * Returns a renderer with a proxy auth token baked into imageProxyFn,
 * so editor preview images bypass the whitelist check.
 */
export function getPreviewRenderer(token: string, author: string = ''): DefaultRenderer {
  const options = {
    ...renderDefaultOptions,
    imageProxyFn: (url: string) => proxifyImageSrc(url, 1536, 0, 'match', token),
  };
  if (!!author && compromisedAccounts.includes(author)) {
    return new DefaultRenderer({ ...options, doNotShowImages: true, doNotShowLinks: true });
  }
  if (!!author && imageUserBlocklist.includes(author)) {
    return new DefaultRenderer({ ...options, doNotShowImages: true });
  }
  return new DefaultRenderer(options);
}
