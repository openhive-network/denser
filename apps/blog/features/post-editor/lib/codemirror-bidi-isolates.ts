import {
  Decoration,
  type DecorationSet,
  Direction,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { RangeSetBuilder, type EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { autoLineDirection } from "./codemirror-line-direction.ts";

// Syntax whose content is LTR whatever the line: kept whole as one left-to-right run.
// OpenTag/CloseTag/SelfClosingTag are the tags of an HTML block, parsed by the HTML grammar.
const LTR_NODES = new Set([
  "URL",
  "Autolink",
  "InlineCode",
  "CodeMark",
  "HTMLTag",
  "OpenTag",
  "CloseTag",
  "SelfClosingTag",
]);
// Markers around text that may be in either direction: isolated in the line's direction,
// so an Arabic word's "**" or "[" stays on its own side of it.
const LINE_DIRECTION_NODES = new Set(["EmphasisMark", "StrikethroughMark", "LinkMark"]);
const LINK_NODES = new Set(["Link", "Image"]);

const ltrIsolate = Decoration.mark({
  attributes: { style: "direction: ltr; unicode-bidi: isolate" },
  bidiIsolate: Direction.LTR,
});
// No `direction` in the style: the span inherits the line's, which bidiIsolate repeats.
const lineIsolates = {
  [Direction.LTR]: Decoration.mark({
    attributes: { style: "unicode-bidi: isolate" },
    bidiIsolate: Direction.LTR,
  }),
  [Direction.RTL]: Decoration.mark({
    attributes: { style: "unicode-bidi: isolate" },
    bidiIsolate: Direction.RTL,
  }),
};

/**
 * Isolates for the markdown and HTML syntax in `ranges`: URLs, inline code and tags as
 * LTR runs, a link's whole `(destination "title")` as one, and emphasis and link-text
 * brackets in the direction of their line.
 */
export function bidiIsolateDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[]
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(state);
  let covered = 0;
  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.from < covered) return node.to > covered;
        if (LTR_NODES.has(node.name)) {
          builder.add(node.from, node.to, ltrIsolate);
          covered = node.to;
          return false;
        }
        if (!LINE_DIRECTION_NODES.has(node.name) || node.from === node.to) return;
        const parent = node.node.parent;
        if (
          state.sliceDoc(node.from, node.to) === "(" &&
          parent &&
          LINK_NODES.has(parent.name) &&
          state.sliceDoc(parent.to - 1, parent.to) === ")"
        ) {
          builder.add(node.from, parent.to, ltrIsolate);
          covered = parent.to;
          return;
        }
        const direction = autoLineDirection(state.doc.lineAt(node.from).text);
        if (direction === null) return;
        builder.add(node.from, node.to, lineIsolates[direction]);
        covered = node.to;
      },
    });
  }
  return builder.finish();
}

/**
 * Markdown/HTML syntax, URLs and inline code are laid out as isolated runs inside a
 * line, and CodeMirror's caret motion follows the same order.
 */
export const syntaxBidiIsolates = ViewPlugin.fromClass(
  class {
    isolates: DecorationSet;

    constructor(view: EditorView) {
      this.isolates = bidiIsolateDecorations(view.state, view.visibleRanges);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.isolates = bidiIsolateDecorations(update.state, update.view.visibleRanges);
      }
    }
  },
  {
    provide: (plugin) => {
      const isolates = (view: EditorView) =>
        view.plugin(plugin)?.isolates ?? Decoration.none;
      // Outer decorations wrap every highlighting mark, so an isolate is never split.
      return [
        EditorView.outerDecorations.of(isolates),
        EditorView.bidiIsolatedRanges.of(isolates),
      ];
    },
  }
);

