import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { pageScrollDelta } = await import('./codemirror-page-scroll.ts');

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
