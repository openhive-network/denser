import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Text } from '@codemirror/state';
import { Direction } from '@codemirror/view';

const { autoLineDirection, lineDirectionDecorations } = await import('./codemirror-line-direction.ts');

/** Line numbers that carry `dir="auto"`. */
function autoLines(lines: string[], ranges?: { from: number; to: number }[]) {
  const doc = Text.of(lines);
  const found: number[] = [];
  lineDirectionDecorations(doc, ranges ?? [{ from: 0, to: doc.length }]).between(
    0,
    doc.length,
    (from, _to, deco) => {
      assert.deepEqual(deco.spec.attributes, { dir: 'auto' });
      found.push(doc.lineAt(from).number);
    }
  );
  return found;
}

describe('lineDirectionDecorations', () => {
  it('gives English, Arabic and markup lines dir="auto", in document order', () => {
    assert.deepEqual(
      autoLines(['Collapsible section:', 'تم إخفاء جميع المنشورات المقترحة.', '<details>', '**نص**']),
      [1, 2, 3, 4]
    );
  });

  it('leaves empty lines and lines without a letter to the UI direction', () => {
    assert.deepEqual(autoLines(['Hello', '', '   ', '---', '1.', '> مرحبا']), [1, 6]);
  });

  it('decorates only the lines in the given ranges, each once', () => {
    const lines = ['one', 'two', 'three', 'four', 'five'];
    const doc = Text.of(lines);
    const ranges = [
      { from: doc.line(2).from, to: doc.line(2).from + 1 },
      { from: doc.line(2).to, to: doc.line(3).from },
      { from: doc.line(5).from, to: doc.line(5).to }
    ];
    assert.deepEqual(autoLines(lines, ranges), [2, 3, 5]);
  });
});

describe('autoLineDirection', () => {
  it('follows the first letter, past digits and markup', () => {
    assert.equal(autoLineDirection('**نص** [link](https://example.com)'), Direction.RTL);
    assert.equal(autoLineDirection('1. <b>x</b> نص'), Direction.LTR);
    assert.equal(autoLineDirection('> שלום'), Direction.RTL);
  });

  it('is null for a line without a letter', () => {
    assert.equal(autoLineDirection('--- 12 **'), null);
  });
});
