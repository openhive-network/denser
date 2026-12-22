import { type RefObject, useEffect } from 'react';

const VISUAL_VIEWPORT_TOP_VAR = '--visual-viewport-top';
const PANNED_ATTRIBUTE = 'data-viewport-panned';
const SHORT_ATTRIBUTE = 'data-viewport-short';
/**
 * Below this visual viewport height (a phone in landscape with the keyboard open) chrome stuck
 * above the text would leave no room for it. In portrait, and in landscape without the keyboard,
 * the visual viewport stays taller.
 */
const SHORT_VISUAL_VIEWPORT_PX = 240;

/**
 * Keeps `--visual-viewport-top` on the element at the visual viewport's offset from the top of
 * the layout viewport, and `data-viewport-panned` on it while that offset is not 0. With the
 * on-screen keyboard open the browser shrinks only the visual viewport and pans it down the
 * layout viewport, which sticky positioning follows, so a sticky element needs it to stay on screen.
 * `data-viewport-short` marks a visual viewport too short to keep the element stuck above the text.
 */
export function useVisualViewportTop(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = ref.current;
    if (!viewport || !element) return;

    const update = () => {
      const top = Math.max(0, viewport.offsetTop);
      element.style.setProperty(VISUAL_VIEWPORT_TOP_VAR, `${top}px`);
      element.toggleAttribute(PANNED_ATTRIBUTE, top > 0);
      element.toggleAttribute(SHORT_ATTRIBUTE, viewport.height < SHORT_VISUAL_VIEWPORT_PX);
    };
    update();
    viewport.addEventListener('scroll', update);
    viewport.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('scroll', update);
      viewport.removeEventListener('resize', update);
      element.style.removeProperty(VISUAL_VIEWPORT_TOP_VAR);
      element.removeAttribute(PANNED_ATTRIBUTE);
      element.removeAttribute(SHORT_ATTRIBUTE);
    };
  }, [ref]);
}
