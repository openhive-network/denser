import { EditorView } from "@codemirror/view";

/** A vertical span in viewport (client) coordinates. */
export interface VerticalSpan {
  top: number;
  bottom: number;
}

/**
 * How far to scroll the page so `caret` lies inside `visible`, `margin` px from its edges: the
 * least movement that does it, 0 when it is already there. A caret taller than the band keeps
 * its top in view.
 */
export function pageScrollDelta(caret: VerticalSpan, visible: VerticalSpan, margin: number): number {
  const top = visible.top + margin;
  const bottom = visible.bottom - margin;
  if (caret.top < top || caret.bottom - caret.top > bottom - top) return caret.top - top;
  if (caret.bottom > bottom) return caret.bottom - bottom;
  return 0;
}

/**
 * The part of the page the user sees: the visual viewport, which the on-screen keyboard
 * shrinks and which can be panned inside the layout viewport, below the chrome stuck at `stickyTop`.
 */
function visibleSpan(win: Window, stickyTop: number): VerticalSpan {
  const viewport = win.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  return { top: Math.max(top, stickyTop), bottom: top + (viewport?.height ?? win.innerHeight) };
}

/**
 * Scrolls in all to bring the cursor in view: a scroll to lines the editor had not drawn yet can
 * miss once their real heights are drawn, and the next one, measured after the editor has handled
 * the scroll, corrects it.
 */
const MAX_PAGE_SCROLLS = 3;

/**
 * Scrolls the page, not the editor, to keep the cursor in view. CodeMirror measures the window
 * from the layout viewport's top down to the visual viewport's height, which, with the keyboard
 * open and the visual viewport panned down, takes text the user sees for text off screen.
 * `stickyTopAfterScrollUp` is the bottom of the chrome stuck at the top once a scroll up has
 * brought back what a scroll down hides of it, which a scroll up has to clear.
 * CodeMirror calls the handler inside its update, where reading the layout throws, so the cursor
 * is measured and the page scrolled in the measure cycle that follows.
 * Requests other than "nearest" go on to CodeMirror's own scrolling.
 */
export const pageScrollIntoView = (stickyTop: () => number, stickyTopAfterScrollUp: () => number) =>
  EditorView.scrollHandler.of((view, range, options) => {
    if (options.y !== "nearest") return false;
    const side = range.empty ? (range.assoc < 0 ? -1 : 1) : range.head > range.anchor ? -1 : 1;
    const scrollToCaret = (scrollsLeft: number) =>
      view.requestMeasure({
        read: () => {
          // The document can have changed since the request
          if (range.head > view.state.doc.length) return 0;
          const caret = view.coordsAtPos(range.head, side);
          if (!caret) return 0;
          const delta = pageScrollDelta(caret, visibleSpan(window, stickyTop()), options.yMargin);
          if (delta >= 0) return delta;
          return pageScrollDelta(caret, visibleSpan(window, stickyTopAfterScrollUp()), options.yMargin);
        },
        write: (delta) => {
          if (!delta) return;
          const before = window.scrollY;
          window.scrollBy(0, delta);
          // Only a scroll that moved the page fires the event (after this), so no later swipe of the user's triggers it
          if (scrollsLeft > 1 && window.scrollY !== before) {
            window.addEventListener("scroll", () => scrollToCaret(scrollsLeft - 1), { once: true });
          }
        },
      });
    scrollToCaret(MAX_PAGE_SCROLLS);
    return true;
  });
