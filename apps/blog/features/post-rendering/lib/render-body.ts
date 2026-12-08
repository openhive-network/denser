import {
  containsHighlightableCode,
  getSyntaxHighlighter,
  highlightLanguagesIn,
  loadSyntaxHighlighter,
  warmUpSyntaxHighlighter,
  type DefaultRenderer
} from '@hive/renderer';
import { getRenderer, getPreviewRenderer } from './renderer';
import { insertFacadeThumbnails } from './facade-thumbnails';
import { toCommunityDescriptionHtml } from './community-description-html';
import { deferTwitchIframes } from './twitch-iframes';

export interface RenderBodyOptions {
  author: string;
  permlink?: string;
  /** the page's main post: its LCP candidate (first image or leading video thumbnail) loads first */
  mainPost?: boolean;
  /** a community description: styled for the sidebar, its embeds shown as their URL (see toCommunityDescriptionHtml) */
  communityDescription?: boolean;
  /** editor preview: images bypass the image proxy's whitelist with this token */
  proxyAuthToken?: string;
}

export { highlightPlainCodeBlocks, withSyntaxHighlightBudget } from './renderer';
export { getBrowserHighlightBudget } from './browser-highlight-budget';

let previewRenderer: { key: string; renderer: DefaultRenderer } | undefined;

// The editor preview re-renders on every keystroke: reuse the renderer built for the same token.
function getCachedPreviewRenderer(token: string, author: string): DefaultRenderer {
  const key = `${token}\n${author}`;
  if (previewRenderer?.key !== key) previewRenderer = { key, renderer: getPreviewRenderer(token, author) };
  return previewRenderer.renderer;
}

/** HTML of a post, comment or community description body (markdown or HTML), ready to display. */
export function renderBody(
  body: string,
  { author, permlink, mainPost = false, communityDescription = false, proxyAuthToken }: RenderBodyOptions
): string {
  const renderer = proxyAuthToken ? getCachedPreviewRenderer(proxyAuthToken, author) : getRenderer(author, mainPost);
  const postContext = author || permlink ? { author, permlink } : undefined;
  const html = renderer.render(body, postContext);
  if (communityDescription) return toCommunityDescriptionHtml(html);
  return deferTwitchIframes(insertFacadeThumbnails(html, { prioritizeLeading: mainPost, proxyAuthToken }));
}

/**
 * Whether `html` from renderBody has code blocks left plain only because the syntax highlighter
 * isn't loaded yet: render again once prepareSyntaxHighlighter resolves true.
 */
export function awaitsSyntaxHighlighter(html: string): boolean {
  return !getSyntaxHighlighter() && containsHighlightableCode(html);
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Loads the syntax highlighter and compiles the grammars the code blocks of `html` (from
 * renderBody) need, each in a task of its own, so that a render highlighting them spends its
 * budget on highlighting, not on a grammar's one-time compilation. Resolves as loadSyntaxHighlighter.
 */
export async function prepareSyntaxHighlighter(html: string): Promise<boolean> {
  if (!(await loadSyntaxHighlighter())) return false;
  for (const lang of highlightLanguagesIn(html)) {
    await nextTask();
    warmUpSyntaxHighlighter([lang]);
  }
  return true;
}
