import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { caretScroll, pageScrollDelta } = await import('./codemirror-page-scroll.ts');

const MARGIN = 5;
// A phone with the keyboard open and the visual viewport panned 400 px down the layout viewport:
// the user sees 400..800, with the toolbar stuck over 400..444.
const VISIBLE = { top: 444, bottom: 800 };

describe('pageScrollDelta', () => {
  it('leaves a cursor the user sees in place, below the visual viewport height of the layout viewport too', () => {
    assert.equal(pageScrollDelta({ top: 700, bottom: 720 }, VISIBLE, MARGIN), 0);
    assert.equal(pageScrollDelta({ top: 449, bottom: 469 }, VISIBLE, MARGIN), 0);
  });

  it('scrolls up just enough to bring a cursor under the toolbar below it', () => {
    assert.equal(pageScrollDelta({ top: 430, bottom: 450 }, VISIBLE, MARGIN), 430 - 449);
  });

  it('scrolls down just enough to bring a cursor behind the keyboard above it', () => {
    assert.equal(pageScrollDelta({ top: 790, bottom: 810 }, VISIBLE, MARGIN), 810 - 795);
  });

  it('keeps the top of a cursor taller than the visible band in view', () => {
    assert.equal(pageScrollDelta({ top: 500, bottom: 1000 }, VISIBLE, MARGIN), 500 - 449);
  });
});

// A phone in landscape, wide enough for the fixed-height editor, with the keyboard open and the
// visual viewport panned 180 px down the layout viewport: the user sees 180..330. The editor's own
// scroller spans 100..600 of the layout viewport, scrolled 600 px down a range of 2000.
const LANDSCAPE_VISIBLE = { top: 180, bottom: 330 };
const SCROLLER = { top: 100, bottom: 600, scrollTop: 600, maxScrollTop: 2000 };
// A scroll up brings the 64 px site header back over 180..244
const LANDSCAPE_VISIBLE_AFTER_SCROLL_UP = { top: 244, bottom: 330 };

describe('caretScroll', () => {
  it('moves neither the editor nor the page for a cursor the user sees, below the visual viewport height', () => {
    const caret = { top: 300, bottom: 320 };
    assert.deepEqual(caretScroll(caret, SCROLLER, LANDSCAPE_VISIBLE, LANDSCAPE_VISIBLE_AFTER_SCROLL_UP, MARGIN), {
      editor: 0,
      page: 0
    });
  });

  it('scrolls the editor to bring a cursor below its scroller in it, then the page above the keyboard', () => {
    const caret = { top: 640, bottom: 660 };
    assert.deepEqual(caretScroll(caret, SCROLLER, LANDSCAPE_VISIBLE, LANDSCAPE_VISIBLE_AFTER_SCROLL_UP, MARGIN), {
      editor: 660 - 595,
      page: 595 - 325
    });
  });

  it('scrolls the page for what the editor cannot scroll past the end of its range', () => {
    const caret = { top: 640, bottom: 660 };
    const atEnd = { ...SCROLLER, scrollTop: 1990 };
    assert.deepEqual(caretScroll(caret, atEnd, LANDSCAPE_VISIBLE, LANDSCAPE_VISIBLE_AFTER_SCROLL_UP, MARGIN), {
      editor: 10,
      page: 650 - 325
    });
  });

  it('scrolls the page up to clear the site header that a scroll up brings back', () => {
    const caret = { top: 150, bottom: 170 };
    assert.deepEqual(caretScroll(caret, SCROLLER, LANDSCAPE_VISIBLE, LANDSCAPE_VISIBLE_AFTER_SCROLL_UP, MARGIN), {
      editor: 0,
      page: 150 - 249
    });
  });

  it('scrolls only the page for an editor that grows with its text', () => {
    const caret = { top: 640, bottom: 660 };
    assert.deepEqual(caretScroll(caret, null, LANDSCAPE_VISIBLE, LANDSCAPE_VISIBLE_AFTER_SCROLL_UP, MARGIN), {
      editor: 0,
      page: 660 - 325
    });
  });
});
