import { RefObject, useLayoutEffect, useRef } from 'react';
import { patchChildren } from '../lib/patch-children';

interface RenderedHtml {
  container: HTMLElement;
  html: string;
  /** `html` parsed, once a patch has needed it. */
  parsed?: HTMLElement;
  /** The HTML React rendered into the container, when it renders one. */
  reactHtml?: string;
}

function parseHtml(html: string): HTMLElement {
  // An inert document parses like `innerHTML` does but loads no images and runs no handlers.
  const parsed = document.implementation.createHTMLDocument('').createElement('div');
  parsed.innerHTML = html;
  return parsed;
}

/**
 * Renders `html` into the container like `dangerouslySetInnerHTML`, but on later changes replaces
 * only the nodes whose markup changed (see `patchChildren`), so e.g. an unchanged image is not
 * reloaded. `undefined` leaves it alone. With `reactHtml`, the HTML React renders into the
 * container (`dangerouslySetInnerHTML`, so a server render holds it), `html` is patched in on top
 * of it, starting again whenever React renders a new one; otherwise the container must not get
 * its children from React.
 */
export function usePatchedHtml(
  containerRef: RefObject<HTMLElement | null>,
  html: string | undefined,
  reactHtml?: string
) {
  const renderedRef = useRef<RenderedHtml | null>(null);

  // Runs after every render: the container may have been remounted without `html` changing.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || html === undefined) return;
    let rendered = renderedRef.current;
    // React sets the container's children when it mounts it and when its HTML changes.
    const renderedByReact =
      reactHtml !== undefined && (rendered?.container !== container || rendered.reactHtml !== reactHtml);
    if (renderedByReact) rendered = { container, html: reactHtml, reactHtml };
    if (rendered?.container === container && rendered.html === html) {
      renderedRef.current = rendered;
      return;
    }

    const parsed = parseHtml(html);
    if (rendered?.container === container) {
      patchChildren(container, rendered.parsed ?? parseHtml(rendered.html), parsed);
    } else {
      container.replaceChildren(...Array.from(parsed.childNodes, (node) => document.importNode(node, true)));
    }
    renderedRef.current = { container, html, parsed, reactHtml };
  });
}
