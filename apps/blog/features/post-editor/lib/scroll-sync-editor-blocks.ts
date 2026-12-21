import type { BlockKind, Span } from './scroll-sync-anchors';

/** One line of the editor document and its vertical extent in the scroller. */
export interface EditorLine extends Span {
  text: string;
}

/** A top-level markdown block of the editor source and its vertical extent. */
export interface EditorBlock extends Span {
  kind: BlockKind;
}

/** An editor line holding image sources, with how many it holds. */
export interface EditorImageLine extends Span {
  imageCount: number;
}

const IMAGE_LINE = /^!\[/;
// Markdown image or raw <img>; a line holding more than one is left unanchored,
// since its images may render side by side.
const IMAGE_SOURCE = /!\[[^\]]*\]\(|<img[\s>]/gi;
const LIST_ITEM = /^[-*+]\s|^\d+[.)]\s/;
const HR_LINE = /^(---|\*\*\*|___)$/;
const HTML_BLOCK = /^<(center|div)[\s>]/i;

const isTableLine = (t: string) => t.startsWith('|') && t.includes('|', 1);

// Text and image lines; without a blank line between them they form one
// markdown paragraph, e.g. an image with its caption on the next line.
const isParagraphLine = (t: string) =>
  !t.startsWith('#') &&
  !HR_LINE.test(t) &&
  !LIST_ITEM.test(t) &&
  !t.startsWith('>') &&
  !isTableLine(t) &&
  !t.startsWith('<') &&
  !t.startsWith('```');

/** Kind of a single-line editor block that none of the multi-line rules took. */
function singleLineKind(trimmed: string): BlockKind {
  if (trimmed.startsWith('#')) return 'heading';
  if (HR_LINE.test(trimmed)) return 'hr';
  if (trimmed.startsWith('<')) return 'html';
  return 'paragraph';
}

/** Index past the closing fence of the code block opened at `start`. */
function skipCodeFence(lines: EditorLine[], start: number): number {
  let idx = start + 1;
  while (idx < lines.length) {
    if (lines[idx++].text.trim().startsWith('```')) break;
  }
  return idx;
}

/** Index past the list started at `start`, with its indented continuations and loose items. */
function skipList(lines: EditorLine[], start: number): number {
  let idx = start + 1;
  while (idx < lines.length) {
    const t = lines[idx].text.trim();
    if (LIST_ITEM.test(t) || (t && /^\s/.test(lines[idx].text))) {
      idx++;
    } else if (!t && idx + 1 < lines.length && LIST_ITEM.test(lines[idx + 1].text.trim())) {
      idx++;
    } else {
      break;
    }
  }
  return idx;
}

/** Index past the run of lines from `start` that `belongs` accepts. */
function skipWhile(lines: EditorLine[], start: number, belongs: (trimmed: string) => boolean): number {
  let idx = start + 1;
  while (idx < lines.length && belongs(lines[idx].text.trim())) idx++;
  return idx;
}

/** Index past the `<center>`/`<div>` block opened at `start`, up to its closing tag. */
function skipHtmlBlock(lines: EditorLine[], start: number, tag: string): number {
  const closingTag = `</${tag.toLowerCase()}>`;
  let idx = start;
  while (idx < lines.length) {
    if (lines[idx++].text.toLowerCase().includes(closingTag)) break;
  }
  return idx;
}

/** Kind of the block starting at `start` and the index past its last line. */
function readBlock(lines: EditorLine[], start: number): { kind: BlockKind; end: number } {
  const trimmed = lines[start].text.trim();
  if (trimmed.startsWith('```')) return { kind: 'code', end: skipCodeFence(lines, start) };
  if (LIST_ITEM.test(trimmed)) return { kind: 'list', end: skipList(lines, start) };
  if (trimmed.startsWith('>')) return { kind: 'quote', end: skipWhile(lines, start, (t) => t.startsWith('>')) };
  if (isTableLine(trimmed)) return { kind: 'table', end: skipWhile(lines, start, isTableLine) };
  const htmlBlock = trimmed.match(HTML_BLOCK);
  if (htmlBlock) return { kind: 'html', end: skipHtmlBlock(lines, start, htmlBlock[1]) };
  if (isParagraphLine(trimmed)) {
    const end = skipWhile(lines, start, (t) => !!t && isParagraphLine(t));
    const imagesOnly = lines.slice(start, end).every((line) => IMAGE_LINE.test(line.text.trim()));
    return { kind: imagesOnly ? 'image' : 'paragraph', end };
  }
  return { kind: singleLineKind(trimmed), end: start + 1 };
}

/**
 * Splits the editor document into its top-level markdown blocks (separated by
 * blank lines, with fenced code, lists, quotes, tables and `<center>`/`<div>`
 * blocks kept whole), each spanning from its first line's top to its last
 * line's bottom.
 */
export function groupEditorBlocks(lines: EditorLine[]): EditorBlock[] {
  const blocks: EditorBlock[] = [];
  let idx = 0;
  while (idx < lines.length) {
    if (!lines[idx].text.trim()) {
      idx++;
      continue;
    }
    const { kind, end } = readBlock(lines, idx);
    blocks.push({ kind, top: lines[idx].top, bottom: lines[end - 1].bottom });
    idx = end;
  }
  return blocks;
}

/** Editor lines holding at least one markdown image or `<img>`. */
export function editorImageLines(lines: EditorLine[]): EditorImageLine[] {
  return lines.flatMap(({ text, top, bottom }) => {
    const imageCount = text.match(IMAGE_SOURCE)?.length ?? 0;
    return imageCount ? [{ top, bottom, imageCount }] : [];
  });
}
