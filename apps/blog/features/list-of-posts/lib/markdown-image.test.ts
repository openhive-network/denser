import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { firstMarkdownImageTarget } from './markdown-image.ts';

// The expression the search replaces: its capture is the expected answer for every body.
const MARKDOWN_IMAGE = /!\[.*?\]\((.*?)\)/;
const PIECES = ['![', '](', '!', '[', ']', '(', ')', 'a', ' ', '\n', '\r', ' ', ' '];
const RANDOM_BODIES = 20000;
const PATHOLOGICAL_PIECES = 30000;

function expectedTarget(body: string): string | null {
  const match = body.match(MARKDOWN_IMAGE);
  return match ? match[1] : null;
}

// A small deterministic generator (mulberry32), so a failing body can be found again.
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('firstMarkdownImageTarget', () => {
  it('finds the target of the first markdown image, as the expression did', () => {
    const bodies = [
      '',
      'no image here',
      '![](https://example.com/a.png)',
      'text ![alt text](https://example.com/a.png) and ![b](https://example.com/b.png)',
      '![one](https://example.com/a.png "title") ![two](b)',
      '![broken\n](https://example.com/a.png)\n![ok](https://example.com/b.png)',
      '![no close](https://example.com/a.png\n![ok](https://example.com/b.png)',
      '![a\r](x)\r\n![b](y)',
      '![a ](x) ![b](y)',
      '![a] (x) ![b](y)',
      '![](x)',
      '![]()',
      '![a](b)c)',
      '![![a](b)](c)'
    ];
    for (const body of bodies) {
      assert.equal(firstMarkdownImageTarget(body), expectedTarget(body), JSON.stringify(body));
    }
  });

  it('gives the same answer as the expression for random bodies of image markup and line ends', () => {
    const random = seededRandom(1861);
    for (let i = 0; i < RANDOM_BODIES; i++) {
      const length = Math.floor(random() * 24);
      let body = '';
      for (let j = 0; j < length; j++) {
        body += PIECES[Math.floor(random() * PIECES.length)];
      }
      assert.equal(firstMarkdownImageTarget(body), expectedTarget(body), JSON.stringify(body));
    }
  });

  it('answers at once for a body of many image openers and targets with no closing parenthesis', () => {
    // The expression backtracks over every pair of openers and targets on this line
    const body = '!['.repeat(PATHOLOGICAL_PIECES) + ']('.repeat(PATHOLOGICAL_PIECES);
    assert.equal(firstMarkdownImageTarget(body), null);
    const lines = `${'!['.repeat(100)}${']('.repeat(100)}\n`.repeat(PATHOLOGICAL_PIECES / 100);
    assert.equal(firstMarkdownImageTarget(`${lines}![a](b)`), 'b');
  });
});
