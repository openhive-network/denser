// The four characters "." does not match in a regular expression: line feed, carriage return, U+2028, U+2029.
const LINE_END = new RegExp('[\\n\\r' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');

/**
 * The target of the first markdown image in `body`: what `/!\[.*?\]\((.*?)\)/` captures, found in one
 * pass. That expression takes seconds to minutes on a body of many `![` followed by many `](` with no `)`.
 * In the first line that has `![`, later `](` and later `)`, the match is the text between the first `](`
 * after the first `![` and the first `)` after it; when the first `![` of a line finds none, no other
 * `![` of that line can.
 */
export function firstMarkdownImageTarget(body: string): string | null {
  let open = body.indexOf('![');
  while (open !== -1) {
    LINE_END.lastIndex = open;
    const lineBreak = LINE_END.exec(body);
    const end = lineBreak ? lineBreak.index : body.length;
    const line = body.slice(open + 2, end);
    const mid = line.indexOf('](');
    if (mid !== -1) {
      const close = line.indexOf(')', mid + 2);
      if (close !== -1) return line.slice(mid + 2, close);
    }
    if (!lineBreak) return null;
    open = body.indexOf('![', end + 1);
  }
  return null;
}
