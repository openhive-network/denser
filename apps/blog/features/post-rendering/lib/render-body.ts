import {
  getSyntaxHighlighter,
  highlightableCodeIn,
  loadSyntaxHighlighter,
  MAIN_THREAD_COSTLY_LANGUAGES,
  startGrammarWarmUp,
  type DefaultRenderer
} from '@hive/renderer';
import { getRenderer, getPreviewRenderer } from './renderer';
import { insertFacadeThumbnails } from './facade-thumbnails';
import { toCommunityDescriptionHtml } from './community-description-html';
import { deferTwitchIframes } from './twitch-iframes';
import { createGrammarWarmUps } from './grammar-warm-ups';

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

export { highlightCachedCodeBlocks, highlightPlainCodeBlocks, withSyntaxHighlightBudget } from './renderer';
export { highlightWithinBrowserBudget } from './browser-highlight-budget';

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
 * A grammar's warm-up (see prepareSyntaxHighlighter) runs in slices of about this much time, a
 * task each, each line in them stopped after about GRAMMAR_WARM_UP_LINE_MILLISECONDS: a cold
 * grammar's line can take tens of milliseconds more than that in regex work V8 cannot interrupt,
 * which keeps a slice's task within 100 ms of the main thread. The grammar's top-level rules, which
 * its first line would compile in one search, are compiled a regex at a time before the lines.
 */
const GRAMMAR_WARM_UP_SLICE_MILLISECONDS = 10;
const GRAMMAR_WARM_UP_LINE_MILLISECONDS = 4;

/**
 * A grammar's warm-up ends after this many slices, warm or not. Compiling its top-level rules a
 * regex at a time takes up to about 20 slices of a cold JavaScript grammar on a phone, before
 * the lines.
 */
const MAX_GRAMMAR_WARM_UP_SLICES = 40;

/** The sources of the code blocks of `html` the browser highlights, by language: not the costly ones. */
function browserHighlightableCodeIn(html: string): Map<string, string[]> {
  const sources = highlightableCodeIn(html);
  for (const lang of MAIN_THREAD_COSTLY_LANGUAGES) sources.delete(lang);
  return sources;
}

/**
 * Whether `html` from renderBody has code blocks left plain only because the syntax highlighter
 * or their grammar isn't loaded yet: render again once prepareSyntaxHighlighter resolves true.
 */
export function awaitsSyntaxHighlighter(html: string): boolean {
  const highlighter = getSyntaxHighlighter();
  return [...browserHighlightableCodeIn(html).keys()].some((lang) => !highlighter?.hasLanguage(lang));
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function warmUpGrammarInSlices(lang: string, sources: string[]): Promise<void> {
  const warmUp = startGrammarWarmUp(lang, sources, GRAMMAR_WARM_UP_LINE_MILLISECONDS);
  for (let slice = 0; slice < MAX_GRAMMAR_WARM_UP_SLICES; slice++) {
    await nextTask();
    if (warmUp.runSlice(GRAMMAR_WARM_UP_SLICE_MILLISECONDS)) return;
  }
}

/** The page's grammar warm-ups: once per language, and again for a body with much more code in it. */
const warmUpGrammarForCode = createGrammarWarmUps(warmUpGrammarInSlices);

/**
 * Loads the syntax highlighter, then the grammar each language of the code blocks of `html` (from
 * renderBody) needs, and warms it up, each step in tasks of its own, so that no step blocks the
 * main thread for long and a render highlighting them spends its budget on highlighting, not on a
 * grammar's one-time load and the compilation of the rules its code uses. A grammar is warmed up
 * on the code of the first body that needs it, over several short tasks, and again on a later body
 * bringing much more code in its language (see createGrammarWarmUps); a later body waits for the
 * warm-up under way. Blocks in a costly language (MAIN_THREAD_COSTLY_LANGUAGES) or one
 * whose grammar fails to load (logged) stay plain. Resolves false when the highlighter itself
 * failed to load.
 */
export async function prepareSyntaxHighlighter(html: string): Promise<boolean> {
  if (!(await loadSyntaxHighlighter([]))) return false;
  for (const [lang, sources] of browserHighlightableCodeIn(html)) {
    if (!getSyntaxHighlighter()?.hasLanguage(lang)) {
      await nextTask();
      if (!(await loadSyntaxHighlighter([lang]))) continue;
    }
    await warmUpGrammarForCode(lang, sources);
  }
  return true;
}
