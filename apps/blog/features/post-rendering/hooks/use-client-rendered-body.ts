import { useEffect, useMemo, useState } from 'react';
import { getLogger } from '@ui/lib/logging';
import { MAX_POST_BODY_LENGTH } from '@transaction/lib/read-answer-checks';
import { useTranslation } from '@/blog/i18n/client';
import type { RenderBodyOptions } from '../lib/render-body';

const logger = getLogger('app');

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

/**
 * Renders `body` in the browser, for bodies the server didn't render (edits, replies just posted,
 * previews). Returns undefined until the renderer has loaded, or when there is no body. A body
 * longer than the chain takes (MAX_POST_BODY_LENGTH) is not rendered, which would hold the main
 * thread for seconds: a notice is returned in its place, without loading the renderer. Code
 * blocks are plain until the syntax highlighter has loaded, then the body is rendered again,
 * highlighting within the page's budget (getBrowserHighlightBudget): blocks past it stay plain.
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
  const tooLong = body !== undefined && body.length > MAX_POST_BODY_LENGTH;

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

  const html = useMemo(() => {
    if (!body) return undefined;
    if (tooLong) return tooLongHtml;
    if (!loaded || !renderBodyModule) return undefined;
    const { renderBody, withSyntaxHighlightBudget, getBrowserHighlightBudget } = renderBodyModule;
    try {
      return withSyntaxHighlightBudget(getBrowserHighlightBudget(preview), () =>
        renderBody(body, { author, permlink, mainPost, communityDescription, proxyAuthToken })
      );
    } catch (error) {
      // The renderer throws on some input; one body must not take the whole page down with it.
      logger.error(error, 'Failed to render the body of @%s/%s', author, permlink ?? '');
      return renderFailedHtml;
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
  const awaitsHighlighter = useMemo(() => Boolean(html && renderBodyModule?.awaitsSyntaxHighlighter(html)), [html]);

  useEffect(() => {
    if (!awaitsHighlighter || !html || !renderBodyModule) return;
    let active = true;
    renderBodyModule.prepareSyntaxHighlighter(html).then((ready) => {
      if (active && ready) setHighlighterLoads((count) => count + 1);
    });
    return () => {
      active = false;
    };
  }, [awaitsHighlighter, html]);

  return html;
}

/**
 * `html` the server rendered with code blocks left plain (`deferred`), those blocks highlighted
 * here once the highlighter has loaded, within the page's budget (getBrowserHighlightBudget); the
 * blocks the server highlighted are kept as they are. Until then, and when not `deferred`, `html`.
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

  return useMemo(() => {
    if (!html || !deferred || !highlighterLoaded || !renderBodyModule) return html;
    const { highlightPlainCodeBlocks, getBrowserHighlightBudget } = renderBodyModule;
    return highlightPlainCodeBlocks(html, getBrowserHighlightBudget(false));
  }, [html, deferred, highlighterLoaded]);
}
