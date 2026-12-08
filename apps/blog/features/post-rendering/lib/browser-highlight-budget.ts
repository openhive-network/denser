import { HighlightBudget } from '@hive/renderer';

/**
 * How much code the browser highlights on one page, in all of its bodies together: those the
 * server left partly plain, and those rendered here (edits, replies just posted). 50 ms of
 * highlighting in total keeps it well within 100 ms of the main thread; blocks left once it is
 * spent stay plain.
 */
const MAX_HIGHLIGHTED_BLOCKS_PER_PAGE = 100;
const MAX_HIGHLIGHTED_UTF8_BYTES_PER_PAGE = 512 * 1024;
const MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE = 50;

/** The editor's preview highlights the author's own text again on each keystroke: this much each time. */
const MAX_HIGHLIGHT_MILLISECONDS_PER_PREVIEW = 50;

let pageBudget: { pathname: string; budget: HighlightBudget } | undefined;

/**
 * The budget a body rendered in the browser highlights within: the one of the page shown, kept
 * until another one is, or a new one for each render of the editor preview.
 */
export function getBrowserHighlightBudget(preview: boolean): HighlightBudget {
  if (preview) return new HighlightBudget(Infinity, Infinity, MAX_HIGHLIGHT_MILLISECONDS_PER_PREVIEW);
  const { pathname } = window.location;
  if (pageBudget?.pathname !== pathname) {
    pageBudget = {
      pathname,
      budget: new HighlightBudget(
        MAX_HIGHLIGHTED_BLOCKS_PER_PAGE,
        MAX_HIGHLIGHTED_UTF8_BYTES_PER_PAGE,
        MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE
      )
    };
  }
  return pageBudget.budget;
}
