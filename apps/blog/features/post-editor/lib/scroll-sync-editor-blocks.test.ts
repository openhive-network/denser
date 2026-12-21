import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { editorImageLines, groupEditorBlocks } = await import('./scroll-sync-editor-blocks.ts');

const LINE_HEIGHT = 20;

/** Editor lines stacked one per LINE_HEIGHT, as CodeMirror's height map lays them out. */
const toLines = (source: string) =>
  source.split('\n').map((text, i) => ({ text, top: i * LINE_HEIGHT, bottom: (i + 1) * LINE_HEIGHT }));

describe('groupEditorBlocks', () => {
  it('gives every paragraph of a long text without images its own block', () => {
    const paragraphs = Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1} of a long text.`);
    const source = ['# Title', ...paragraphs.slice(0, 20), '## Middle', ...paragraphs.slice(20)].join('\n\n');

    const blocks = groupEditorBlocks(toLines(source));

    assert.equal(blocks.length, 47);
    assert.equal(blocks.filter((b) => b.kind === 'paragraph').length, 45);
    assert.deepEqual(blocks[21], { kind: 'heading', top: 42 * LINE_HEIGHT, bottom: 43 * LINE_HEIGHT });
    assert.deepEqual(blocks[46], { kind: 'paragraph', top: 92 * LINE_HEIGHT, bottom: 93 * LINE_HEIGHT });
  });

  it('keeps multi-line blocks whole', () => {
    const source = [
      'First line',
      'second line',
      '',
      '- one',
      '',
      '- two',
      '  continued',
      '',
      '> quote',
      '> more',
      '',
      '```',
      'code',
      '',
      '```',
      '| a | b |',
      '| - | - |',
      '<center>',
      '![x](https://example.com/x.png)',
      '</center>',
      '---'
    ].join('\n');

    assert.deepEqual(
      groupEditorBlocks(toLines(source)).map(({ kind, top, bottom }) => [kind, top / LINE_HEIGHT, bottom / LINE_HEIGHT]),
      [
        ['paragraph', 0, 2],
        ['list', 3, 7],
        ['quote', 8, 10],
        ['code', 11, 15],
        ['table', 15, 17],
        ['html', 17, 20],
        ['hr', 20, 21]
      ]
    );
  });

  it('tells image-only paragraphs from captioned ones', () => {
    const source = '![a](https://example.com/a.png)\n\n![b](https://example.com/b.png)\nCaption';
    assert.deepEqual(
      groupEditorBlocks(toLines(source)).map((b) => b.kind),
      ['image', 'paragraph']
    );
  });
});

describe('editorImageLines', () => {
  it('counts the image sources of each line holding any', () => {
    const source = 'text\n![a](https://example.com/a.png) <img src="b.png">\n![c](https://example.com/c.png)';
    assert.deepEqual(editorImageLines(toLines(source)), [
      { top: 20, bottom: 40, imageCount: 2 },
      { top: 40, bottom: 60, imageCount: 1 }
    ]);
  });
});
