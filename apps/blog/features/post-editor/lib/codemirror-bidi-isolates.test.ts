import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { Direction } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { Autolink } from '@lezer/markdown';

const { bidiIsolateDecorations } = await import('./codemirror-bidi-isolates.ts');

const LTR_STYLE = 'direction: ltr; unicode-bidi: isolate';
const LINE_STYLE = 'unicode-bidi: isolate';

/** Each isolate as its text and kind: `ltr` (forced), `line-ltr` or `line-rtl` (inherited). */
function isolates(text: string, ranges?: { from: number; to: number }[]) {
  const state = EditorState.create({ doc: text, extensions: markdown({ extensions: [Autolink] }) });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const found: [string, string][] = [];
  bidiIsolateDecorations(state, ranges ?? [{ from: 0, to: state.doc.length }]).between(
    0,
    state.doc.length,
    (from, to, deco) => {
      const { style } = deco.spec.attributes;
      const rtl = deco.spec.bidiIsolate === Direction.RTL;
      if (style === LTR_STYLE) {
        assert.equal(rtl, false);
        found.push([state.sliceDoc(from, to), 'ltr']);
      } else {
        assert.equal(style, LINE_STYLE);
        found.push([state.sliceDoc(from, to), rtl ? 'line-rtl' : 'line-ltr']);
      }
    }
  );
  return found;
}

describe('bidiIsolateDecorations', () => {
  it('keeps syntax, URLs and code of an Arabic line LTR and its markers in the line direction', () => {
    assert.deepEqual(isolates('**نص** [رابط](https://example.com) <b>x</b> `code` و https://hive.blog/x'), [
      ['**', 'line-rtl'],
      ['**', 'line-rtl'],
      ['[', 'line-rtl'],
      [']', 'line-rtl'],
      ['(https://example.com)', 'ltr'],
      ['<b>', 'ltr'],
      ['</b>', 'ltr'],
      ['`code`', 'ltr'],
      ['https://hive.blog/x', 'ltr']
    ]);
  });

  it('gives the markers of an English line the LTR line direction', () => {
    assert.deepEqual(isolates('*text* ![alt](a.png "title") <https://a.b>'), [
      ['*', 'line-ltr'],
      ['*', 'line-ltr'],
      ['![', 'line-ltr'],
      [']', 'line-ltr'],
      ['(a.png "title")', 'ltr'],
      ['<https://a.b>', 'ltr']
    ]);
  });

  it('isolates only the syntax in the given ranges, each once', () => {
    const text = '`a`\n\nنص\n\n**b** `c`';
    assert.deepEqual(
      isolates(text, [
        { from: 0, to: 1 },
        { from: 2, to: 3 },
        { from: text.indexOf('**'), to: text.length }
      ]),
      [
        ['`a`', 'ltr'],
        ['**', 'line-ltr'],
        ['**', 'line-ltr'],
        ['`c`', 'ltr']
      ]
    );
  });
});
