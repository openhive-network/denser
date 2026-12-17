import {
  Decoration,
  type DecorationSet,
  Direction,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { RangeSetBuilder, type Text } from "@codemirror/state";

// A line without a letter (empty, "---", "1.") is left undecorated so it keeps the UI
// direction: browsers disagree on what dir="auto" resolves to without a strong character.
const LETTER = /\p{L}/u;
const RTL_LETTER =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}]/u;

/**
 * The direction `dir="auto"` gives a line of this text: that of its first letter,
 * or null when it has none (the line then keeps the UI direction).
 */
export function autoLineDirection(text: string): Direction | null {
  const letter = LETTER.exec(text);
  if (!letter) return null;
  return RTL_LETTER.test(letter[0]) ? Direction.RTL : Direction.LTR;
}

const autoDirection = Decoration.line({ attributes: { dir: "auto" } });

/** `dir="auto"` on every line in `ranges` that holds a letter. */
export function lineDirectionDecorations(
  doc: Text,
  ranges: readonly { from: number; to: number }[]
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let nextLine = 1;
  for (const { from, to } of ranges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      if (line.number >= nextLine && autoLineDirection(line.text) !== null) {
        builder.add(line.from, line.from, autoDirection);
      }
      nextLine = Math.max(nextLine, line.number + 1);
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const lineDirectionPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = lineDirectionDecorations(view.state.doc, view.visibleRanges);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = lineDirectionDecorations(
          update.state.doc,
          update.view.visibleRanges
        );
      }
    }
  },
  { decorations: (plugin) => plugin.decorations }
);

/**
 * Each line takes its direction (and so its alignment) from its own text, whatever
 * the UI language; CodeMirror then reads that direction per line for caret motion.
 */
export const lineTextDirection = [
  EditorView.perLineTextDirection.of(true),
  lineDirectionPlugin,
];
