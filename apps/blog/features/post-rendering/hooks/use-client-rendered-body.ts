import { useEffect, useMemo, useState } from 'react';
import { getLogger } from '@ui/lib/logging';
import { useTranslation } from '@/blog/i18n/client';

import type { RenderBodyOptions } from '../lib/render-body';

const logger = getLogger('app');

/**
 * The longest body rendered in the browser, in UTF-16 code units (1 MiB). Not the chain's limit:
 * hivemind applies edits to the stored body, so a post can outgrow a 64 KB transaction. This only
 * keeps bodies far beyond anything stored from holding the main thread for seconds.
 */
const MAX_RENDERED_BODY_LENGTH = 1_048_576;

type RenderBodyModule = typeof import('../lib/render-body');

// Loaded on first use, so the renderer stays out of the page's initial JS.
let renderBodyModule: RenderBodyModule | undefined;

function escapeHtmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function loadRenderBody(): Promise<RenderBodyModule> {
  renderBodyModule ??= await import('../lib/render-body');
  return renderBodyModule;
}

/** HTML a render highlighted code in, and whether it left blocks plain a later task may highlight. */
interface HighlightedHtml {
  html: string;
  unfinished: boolean;
}

/**
 * At most this many passes over one body after its render: 40 tasks of 50 ms are a page's 2 s of
 * highlighting (browser-highlight-budget). It also ends the passes of the editor preview, which
 * has no page time to run out of.
 */
const MAX_HIGHLIGHT_PASSES = 40;

/**
 * `rendered`'s HTML, its code blocks left plain for lack of the task's budget highlighted
 * afterwards: a pass at a time, each in a task of its own, while the last one left such blocks
 * (see highlightWithinBrowserBudget), at most MAX_HIGHLIGHT_PASSES times.
 */
function useRemainingCodeHighlight(rendered: HighlightedHtml | undefined, preview: boolean): string | undefined {
  const [pass, setPass] = useState<{ of: HighlightedHtml; highlighted: HighlightedHtml; count: number }>();
  const current = pass?.of === rendered ? pass : undefined;
  const latest = current?.highlighted ?? rendered;
  const count = current?.count ?? 0;

  useEffect(() => {
    if (!rendered || !latest?.unfinished || count >= MAX_HIGHLIGHT_PASSES || !renderBodyModule) return;
    const { highlightPlainCodeBlocks, highlightWithinBrowserBudget } = renderBodyModule;
    const timer = setTimeout(() => {
      const { result, unfinished } = highlightWithinBrowserBudget(preview, (budget) =>
        highlightPlainCodeBlocks(latest.html, budget)
      );
      setPass({ of: rendered, highlighted: { html: result, unfinished }, count: count + 1 });
    }, 0);
    return () => clearTimeout(timer);
  }, [rendered, latest, count, preview]);

  return latest?.html;
}

/**
 * Renders `body` in the browser, for bodies the server didn't render (edits, replies just posted,
 * previews). Returns undefined until the renderer has loaded, or when there is no body. A body
 * longer than MAX_RENDERED_BODY_LENGTH is not rendered, which would hold the main
 * thread for seconds: a notice is returned in its place, without loading the renderer. Code
 * blocks are plain until the syntax highlighter has loaded, then the body is rendered again,
 * highlighting within the browser's budget (highlightWithinBrowserBudget), and the blocks it left
 * plain for lack of the task's budget are highlighted in later tasks while the page has time left.
 *
 * @param preview - the editor's preview of the reader's own text: highlighted within a budget of its own each render
 */
export function useClientRenderedBody(
  body: string | undefined,
  { author, permlink, mainPost, communityDescription, proxyAuthToken }: RenderBodyOptions,
  preview = false
): string | undefined {
  const [loaded, setLoaded] = useState(() => Boolean(renderBodyModule));
  const [highlighterLoads, setHighlighterLoads] = useState(0);
  const tooLong = body !== undefined && body.length > MAX_RENDERED_BODY_LENGTH;

  useEffect(() => {
    if (!body || tooLong || loaded) return;
    let active = true;
    loadRenderBody()
      .then(() => {
        if (active) setLoaded(true);
      })
      .catch((error) => logger.error(error, 'Failed to load the post renderer'));
    return () => {
      active = false;
    };
  }, [body, tooLong, loaded]);

  const { t } = useTranslation('common_blog');
  const renderFailedHtml = `<p><em>${escapeHtmlText(t('post_content.body.render_failed'))}</em></p>`;
  const tooLongHtml = `<p><em>${escapeHtmlText(t('post_content.body.too_long'))}</em></p>`;

  const rendered = useMemo((): HighlightedHtml | undefined => {
    if (!body) return undefined;
    if (tooLong) return { html: tooLongHtml, unfinished: false };
    if (!loaded || !renderBodyModule) return undefined;
    const { renderBody, withSyntaxHighlightBudget, highlightWithinBrowserBudget } = renderBodyModule;
    try {
      const { result, unfinished } = highlightWithinBrowserBudget(preview, (budget) =>
        withSyntaxHighlightBudget(budget, () =>
          renderBody(body, { author, permlink, mainPost, communityDescription, proxyAuthToken })
        )
      );
      return { html: result, unfinished };
    } catch (error) {
      // The renderer throws on some input; one body must not take the whole page down with it.
      logger.error(error, 'Failed to render the body of @%s/%s', author, permlink ?? '');
      return { html: renderFailedHtml, unfinished: false };
    }
    // highlighterLoads: render again once the highlighter has loaded
  }, [
    body,
    tooLong,
    tooLongHtml,
    loaded,
    author,
    permlink,
    mainPost,
    communityDescription,
    proxyAuthToken,
    highlighterLoads,
    renderFailedHtml,
    preview
  ]);
  const html = useRemainingCodeHighlight(rendered, preview);
  const renderedHtml = rendered?.html;
  const awaitsHighlighter = useMemo(
    () => Boolean(renderedHtml && renderBodyModule?.awaitsSyntaxHighlighter(renderedHtml)),
    [renderedHtml]
  );

  useEffect(() => {
    if (!awaitsHighlighter || !renderedHtml || !renderBodyModule) return;
    let active = true;
    renderBodyModule.prepareSyntaxHighlighter(renderedHtml).then((ready) => {
      if (active && ready) setHighlighterLoads((count) => count + 1);
    });
    return () => {
      active = false;
    };
  }, [awaitsHighlighter, renderedHtml]);

  return html;
}

/**
 * `html` the server rendered with code blocks left plain (`deferred`), those blocks highlighted
 * here once the highlighter has loaded, within the browser's budget (highlightWithinBrowserBudget),
 * in as many tasks as that takes while the page has time left; the blocks the server highlighted
 * are kept as they are. Blocks an earlier render highlighted (the same body shown again) are taken
 * from the cache on the first render, taking no time. Until then, and when not `deferred`, `html`.
 */
export function useDeferredCodeHighlight(html: string | undefined, deferred: boolean): string | undefined {
  const [highlighterLoaded, setHighlighterLoaded] = useState(false);

  useEffect(() => {
    if (!html || !deferred || highlighterLoaded) return;
    let active = true;
    loadRenderBody()
      .then((loadedModule) => loadedModule.prepareSyntaxHighlighter(html))
      .then((ready) => {
        if (active && ready) setHighlighterLoaded(true);
      })
      .catch((error) => logger.error(error, 'Failed to load the post renderer'));
    return () => {
      active = false;
    };
  }, [html, deferred, highlighterLoaded]);

  const cached = useMemo(
    () => (html && deferred && renderBodyModule ? renderBodyModule.highlightCachedCodeBlocks(html) : html),
    [html, deferred]
  );

  const highlighted = useMemo((): HighlightedHtml | undefined => {
    if (!cached || !deferred || !highlighterLoaded || !renderBodyModule) return undefined;
    const { highlightPlainCodeBlocks, highlightWithinBrowserBudget } = renderBodyModule;
    const { result, unfinished } = highlightWithinBrowserBudget(false, (budget) => highlightPlainCodeBlocks(cached, budget));
    return { html: result, unfinished };
  }, [cached, deferred, highlighterLoaded]);
  return useRemainingCodeHighlight(highlighted, false) ?? cached;
}
