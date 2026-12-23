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

/** An editor's own scroller: the part of the page its text shows in, and its scroll position and range */
export interface EditorScroller extends VerticalSpan {
  scrollTop: number;
  maxScrollTop: number;
}

/** How far to scroll the editor's own scroller, then the page, to bring the cursor in view */
export interface CaretScroll {
  editor: number;
  page: number;
}

/**
 * The least scrolling that brings `caret` inside `visible`, `margin` px from its edges: first of
 * the editor's own `scroller` (null for an editor that grows with its text), as far as its range
 * allows, then of the page. A scroll of the page up brings back what a scroll down hides of the
 * chrome stuck at the top, so the page scrolls up to clear `visibleAfterScrollUp` instead.
 */
export function caretScroll(
  caret: VerticalSpan,
  scroller: EditorScroller | null,
  visible: VerticalSpan,
  visibleAfterScrollUp: VerticalSpan,
  margin: number
): CaretScroll {
  const editor = scroller
    ? Math.min(Math.max(scroller.scrollTop + pageScrollDelta(caret, scroller, margin), 0), scroller.maxScrollTop) -
      scroller.scrollTop
    : 0;
  const shown = { top: caret.top - editor, bottom: caret.bottom - editor };
  const page = pageScrollDelta(shown, visible, margin);
  return { editor, page: page >= 0 ? page : pageScrollDelta(shown, visibleAfterScrollUp, margin) };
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

/** The editor's scroller while its text overflows it (a fixed-height editor); null otherwise */
function editorScroller(scrollDOM: HTMLElement): EditorScroller | null {
  const maxScrollTop = scrollDOM.scrollHeight - scrollDOM.clientHeight;
  if (maxScrollTop <= 0) return null;
  const { top } = scrollDOM.getBoundingClientRect();
  return { top, bottom: top + scrollDOM.clientHeight, scrollTop: scrollDOM.scrollTop, maxScrollTop };
}

/**
 * Scrolls in all to bring the cursor in view: a scroll to lines the editor had not drawn yet can
 * miss once their real heights are drawn, and the next one, measured after the editor has handled
 * the scroll, corrects it.
 */
const MAX_PAGE_SCROLLS = 3;

/**
 * Scrolls the editor's own scroller, if it has one, and the page to keep the cursor in view.
 * CodeMirror measures the window from the layout viewport's top down to the visual viewport's
 * height, which, with the keyboard open and the visual viewport panned down, takes text the user
 * sees for text off screen, and scrolls it away.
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
        read: (): CaretScroll | null => {
          // The document can have changed since the request
          if (range.head > view.state.doc.length) return null;
          const caret = view.coordsAtPos(range.head, side);
          if (!caret) return null;
          return caretScroll(
            caret,
            editorScroller(view.scrollDOM),
            visibleSpan(window, stickyTop()),
            visibleSpan(window, stickyTopAfterScrollUp()),
            options.yMargin
          );
        },
        write: (scroll) => {
          if (!scroll) return;
          const { scrollDOM } = view;
          const pageBefore = window.scrollY;
          const editorBefore = scrollDOM.scrollTop;
          if (scroll.editor) scrollDOM.scrollTop += scroll.editor;
          if (scroll.page) window.scrollBy(0, scroll.page);
          if (scrollsLeft <= 1) return;
          // Only a scroll that moved fires the event (after this), so no later swipe of the user's triggers it
          const correct = () => scrollToCaret(scrollsLeft - 1);
          if (window.scrollY !== pageBefore) window.addEventListener("scroll", correct, { once: true });
          else if (scrollDOM.scrollTop !== editorBefore) scrollDOM.addEventListener("scroll", correct, { once: true });
        },
      });
    scrollToCaret(MAX_PAGE_SCROLLS);
    return true;
  });
