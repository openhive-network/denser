import {
  getSyntaxHighlighter,
  highlightLanguagesIn,
  loadSyntaxHighlighter,
  MAIN_THREAD_COSTLY_LANGUAGES,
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

/** The languages of the code blocks of `html` the browser highlights: not the costly ones. */
function browserHighlightLanguagesIn(html: string): string[] {
  return highlightLanguagesIn(html).filter((lang) => !MAIN_THREAD_COSTLY_LANGUAGES.has(lang));
}

/**
 * Whether `html` from renderBody has code blocks left plain only because the syntax highlighter
 * or their grammar isn't loaded yet: render again once prepareSyntaxHighlighter resolves true.
 */
export function awaitsSyntaxHighlighter(html: string): boolean {
  const highlighter = getSyntaxHighlighter();
  return browserHighlightLanguagesIn(html).some((lang) => !highlighter?.hasLanguage(lang));
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Loads the syntax highlighter, then the grammar each language of the code blocks of `html` (from
 * renderBody) needs and compiles it, each step in a task of its own, so that no step blocks the
 * main thread for long and a render highlighting them spends its budget on highlighting, not on a
 * grammar's one-time load and compilation. Blocks in a costly language (MAIN_THREAD_COSTLY_LANGUAGES)
 * or one whose grammar fails to load (logged) stay plain. Resolves false when the highlighter
 * itself failed to load.
 */
export async function prepareSyntaxHighlighter(html: string): Promise<boolean> {
  if (!(await loadSyntaxHighlighter([]))) return false;
  for (const lang of browserHighlightLanguagesIn(html)) {
    await nextTask();
    if (!(await loadSyntaxHighlighter([lang]))) continue;
    await nextTask();
    warmUpSyntaxHighlighter([lang]);
  }
  return true;
}
