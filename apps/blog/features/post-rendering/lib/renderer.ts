import { DefaultRenderer, HighlightBudget, SyntaxHighlightPlugin } from '@hive/renderer';
import { proxifyImageSrc } from '@ui/lib/proxify-images';
import { BODY_IMAGE_SIZES, getBodyImageSrcSet } from './body-image-sources';
import { RENDERER_PLUGINS } from './renderer-plugins';
import { isLinkSafe } from './link-safety';

import imageUserBlocklist from '@hive/ui/config/lists/image-user-blocklist';
import { isCompromisedAccount } from '@hive/ui/config/lists/compromised-accounts';

import { configuredSiteDomain } from '@hive/ui/config/public-vars';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

// One instance for every renderer, so they share its cache of highlighted code blocks.
const syntaxHighlightPlugin = new SyntaxHighlightPlugin();

/** Runs the synchronous `render`, highlighting code blocks meanwhile only within `budget`. */
export function withSyntaxHighlightBudget<T>(budget: HighlightBudget, render: () => T): T {
  return syntaxHighlightPlugin.withBudget(budget, render);
}

/** Rendered `html` with the code blocks it holds plain highlighted, within `budget`. */
export function highlightPlainCodeBlocks(html: string, budget: HighlightBudget): string {
  return syntaxHighlightPlugin.withBudget(budget, () => syntaxHighlightPlugin.postProcess(html));
}

/**
 * Rendered `html` with the code blocks it holds plain that an earlier render highlighted (served
 * from the cache) highlighted, taking no time: the rest stay plain.
 */
export function highlightCachedCodeBlocks(html: string): string {
  return highlightPlainCodeBlocks(html, new HighlightBudget(Infinity, Infinity, 0));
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
  plugins: [...RENDERER_PLUGINS, syntaxHighlightPlugin],
  imageProxyFn: (url: string) => proxifyImageSrc(url, 1536, 0),
  imageSrcSetFn: (url: string) => getBodyImageSrcSet(url),
  imageSizes: BODY_IMAGE_SIZES,
  usertagUrlFn: (account: string) => (basePath ? `${basePath}/@${account}` : `/@${account}`),
  hashtagUrlFn: (hashtag: string) => (basePath ? `${basePath}/trending/${hashtag}` : `/trending/${hashtag}`),
  isLinkSafeFn: (url: string) => isLinkSafe(url),
  addExternalCssClassToMatchingLinksFn: (url: string) => !isLinkSafe(url)
};

const rendererRegular = new DefaultRenderer(renderDefaultOptions);

const rendererMainPost = new DefaultRenderer({
  ...renderDefaultOptions,
  prioritizeFirstImage: true
});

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

/**
 * @param mainPost - the page's main post: its first body image is the LCP candidate,
 *   so it loads eagerly at high priority instead of lazily
 */
export function getRenderer(author: string = '', mainPost = false): DefaultRenderer {
  if (!!author && isCompromisedAccount(author)) {
    return rendererCompromised;
  }
  if (!!author && imageUserBlocklist.includes(author)) {
    return rendererNoImages;
  }
  return mainPost ? rendererMainPost : rendererRegular;
}

/**
 * Returns a renderer with a proxy auth token baked into imageProxyFn,
 * so editor preview images bypass the whitelist check.
 */
export function getPreviewRenderer(token: string, author: string = ''): DefaultRenderer {
  const options = {
    ...renderDefaultOptions,
    imageProxyFn: (url: string) => proxifyImageSrc(url, 1536, 0, 'match', token),
    imageSrcSetFn: (url: string) => getBodyImageSrcSet(url, token),
  };
  if (!!author && isCompromisedAccount(author)) {
    return new DefaultRenderer({ ...options, doNotShowImages: true, doNotShowLinks: true });
  }
  if (!!author && imageUserBlocklist.includes(author)) {
    return new DefaultRenderer({ ...options, doNotShowImages: true });
  }
  return new DefaultRenderer(options);
}
