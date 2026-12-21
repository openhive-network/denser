import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

/** The part of the EditContext API (not yet in TypeScript's DOM types) this plugin calls. */
interface CaretBoundsTarget {
  updateSelectionBounds(bounds: DOMRect): void;
}

function caretBoundsTarget(element: HTMLElement): CaretBoundsTarget | null {
  const context: unknown = Reflect.get(element, "editContext");
  if (typeof context !== "object" || context === null) return null;
  const update: unknown = Reflect.get(context, "updateSelectionBounds");
  return typeof update === "function" ? { updateSelectionBounds: (bounds) => update.call(context, bounds) } : null;
}

/**
 * Reports the cursor's drawn position as the EditContext selection bounds.
 *
 * CodeMirror uses an EditContext on Android and measures the selection bounds from the DOM
 * range, which is an empty rect at the viewport origin for a cursor on an empty line. With the
 * on-screen keyboard open Chrome scrolls those bounds into view, so a tap on an empty line made
 * the page jump towards its top. This runs in the measure cycle's write phase, after
 * CodeMirror's own read, so its bounds are the ones that stay; it measures whenever CodeMirror
 * does, on scrolls included.
 */
export const editContextCaretBounds = ViewPlugin.fromClass(
  class {
    private readonly measureRequest = {
      key: this,
      read: (view: EditorView) => {
        const { main } = view.state.selection;
        return main.empty ? view.coordsAtPos(main.head, main.assoc || 1) : null;
      },
      write: (caret: { left: number; right: number; top: number; bottom: number } | null, view: EditorView) => {
        const target = caretBoundsTarget(view.contentDOM);
        if (!caret || !target) return;
        target.updateSelectionBounds(new DOMRect(caret.left, caret.top, caret.right - caret.left, caret.bottom - caret.top));
      },
    };

    private readonly view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      this.measure();
    }

    measure() {
      if (caretBoundsTarget(this.view.contentDOM)) this.view.requestMeasure(this.measureRequest);
    }

    update(update: ViewUpdate) {
      if (update.selectionSet || update.docChanged || update.geometryChanged || update.focusChanged) this.measure();
    }
  },
  {
    // CodeMirror runs scroll observers on a scroll of the page and of its own scroller alike.
    eventObservers: {
      scroll() {
        this.measure();
      },
    },
  }
);
