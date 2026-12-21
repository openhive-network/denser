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
 * Scrolls the page, not the editor, to keep the cursor in view. CodeMirror measures the window
 * from the layout viewport's top down to the visual viewport's height, which, with the keyboard
 * open and the visual viewport panned down, takes text the user sees for text off screen.
 * Requests other than "nearest" go on to CodeMirror's own scrolling.
 */
export const pageScrollIntoView = (stickyTop: () => number) =>
  EditorView.scrollHandler.of((view, range, options) => {
    if (options.y !== "nearest") return false;
    const side = range.empty ? (range.assoc < 0 ? -1 : 1) : range.head > range.anchor ? -1 : 1;
    const caret = view.coordsAtPos(range.head, side);
    if (!caret) return false;
    const delta = pageScrollDelta(caret, visibleSpan(window, stickyTop()), options.yMargin);
    if (delta) window.scrollBy(0, delta);
    return true;
  });
