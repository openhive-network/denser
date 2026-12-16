import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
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

type RenderBodyModule = typeof import('../lib/browser-code-highlight');

// Loaded on first use, so the renderer stays out of the page's initial JS.
let renderBodyModule: RenderBodyModule | undefined;

function escapeHtmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function loadRenderBody(): Promise<RenderBodyModule> {
  renderBodyModule ??= await import('../lib/browser-code-highlight');
  return renderBodyModule;
}

/**
 * Highlights the code blocks `html` holds plain in the highlight worker (see highlightCode) while
 * mounted with it, counting up `setHighlightedCount` each time that highlighted blocks: renders
 * depending on the count serve them.
 */
function useCodeHighlight(
  html: string | undefined,
  preview: boolean,
  setHighlightedCount: Dispatch<SetStateAction<number>>
): void {
  useEffect(() => {
    if (!html) return;
    const controller = new AbortController();
    loadRenderBody()
      .then((loadedModule) =>
        loadedModule.awaitsCodeHighlight(html)
          ? loadedModule.highlightCode(html, { preview, signal: controller.signal })
          : false
      )
      .then((highlighted) => {
        if (highlighted && !controller.signal.aborted) setHighlightedCount((count) => count + 1);
      })
      .catch((error) => logger.error(error, 'Failed to highlight code blocks'));
    return () => controller.abort();
  }, [html, preview, setHighlightedCount]);
}

/**
 * Renders `body` in the browser, for bodies the server didn't render (edits, replies just posted,
 * previews). Returns undefined until the renderer has loaded, or when there is no body. A body
 * longer than MAX_RENDERED_BODY_LENGTH is not rendered, which would hold the main
 * thread for seconds: a notice is returned in its place, without loading the renderer. Code
 * blocks are plain until the highlight worker has highlighted them (useCodeHighlight), then the
 * body is rendered again, serving them highlighted.
 *
 * @param preview - the editor's preview of the reader's own text: not limited by its page's highlighting time
 */
export function useClientRenderedBody(
  body: string | undefined,
  { author, permlink, mainPost, communityDescription, proxyAuthToken }: RenderBodyOptions,
  preview = false
): string | undefined {
  const [loaded, setLoaded] = useState(() => Boolean(renderBodyModule));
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

  const [highlightedCount, setHighlightedCount] = useState(0);
  const rendered = useMemo((): string | undefined => {
    if (!body) return undefined;
    if (tooLong) return tooLongHtml;
    if (!loaded || !renderBodyModule) return undefined;
    try {
      return renderBodyModule.renderBody(body, { author, permlink, mainPost, communityDescription, proxyAuthToken });
    } catch (error) {
      // The renderer throws on some input; one body must not take the whole page down with it.
      logger.error(error, 'Failed to render the body of @%s/%s', author, permlink ?? '');
      return renderFailedHtml;
    }
    // highlightedCount: render again once the highlight worker has highlighted blocks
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
    highlightedCount,
    renderFailedHtml
  ]);
  useCodeHighlight(rendered, preview, setHighlightedCount);
  return rendered;
}

/**
 * `html` the server rendered with code blocks left plain (`deferred`), those blocks highlighted
 * here by the highlight worker (useCodeHighlight); the blocks the server highlighted are kept as
 * they are. Blocks an earlier render highlighted (the same body shown again) are taken from the
 * cache on the first render, taking no time. Until then, and when not `deferred`, `html`.
 */
export function useDeferredCodeHighlight(html: string | undefined, deferred: boolean): string | undefined {
  const [highlightedCount, setHighlightedCount] = useState(0);
  useCodeHighlight(deferred ? html : undefined, false, setHighlightedCount);
  return useMemo(
    () => (html && deferred && renderBodyModule ? renderBodyModule.highlightCachedCodeBlocks(html) : html),
    // highlightedCount: serve the blocks the highlight worker highlighted
    [html, deferred, highlightedCount]
  );
}
