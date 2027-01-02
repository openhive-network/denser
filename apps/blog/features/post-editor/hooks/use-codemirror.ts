import { useEffect, useRef } from "react";
import {
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
  ViewUpdate,
  highlightActiveLine,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
} from "@codemirror/view";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { Autolink } from "@lezer/markdown";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  type CompletionSource,
} from "@codemirror/autocomplete";
import {
  bracketMatching,
  syntaxHighlighting,
  defaultHighlightStyle,
} from "@codemirror/language";
import { wrapSelection } from "../lib/codemirror-commands";
import { lightTheme, darkCompartment, isDarkMode } from "../lib/codemirror-theme";
import { lineTextDirection } from "../lib/codemirror-line-direction";
import { syntaxBidiIsolates } from "../lib/codemirror-bidi-isolates";
import { editContextCaretBounds } from "../lib/codemirror-edit-context-caret";
import { pageScrollIntoView } from "../lib/codemirror-page-scroll";
import { followVisualViewport, type ViewportGeometry } from "../lib/follow-visual-viewport";
import { SHOWN_SITE_HEADER_PX, SITE_HEADER_OFFSET_VAR } from "@/blog/features/layouts/site-header/site-header-offset";

const labelCompartment = new Compartment();
const mentionCompartment = new Compartment();
const sizeCompartment = new Compartment();

// Tailwind's `md` breakpoint: below it the editor grows with its text and the page scrolls.
const PHONE_MEDIA_QUERY = "(max-width: 767.98px)";

/** A fixed-height editor that scrolls its own text. */
const fixedHeight = (height: number) =>
  EditorView.theme({
    "&": { height: `${height}px` },
    ".cm-scroller": { overflow: "auto", overscrollBehavior: "contain" },
  });

/**
 * An editor as tall as its text, at least `minHeight`, with no scrolling of its
 * own: a swipe on it scrolls the page.
 */
const growWithContent = (minHeight: number, stickyTop: () => number) => [
  EditorView.theme({
    "&": { height: "auto" },
    ".cm-scroller": { overflow: "visible" },
    ".cm-content": { minHeight: `${minHeight}px` },
  }),
  EditorView.scrollMargins.of(() => ({ top: stickyTop() })),
];

/** The bottom of `element` while it is sticky, which it is not on a visual viewport too short for it; 0 otherwise. */
const stuckBottom = (element: HTMLElement | null | undefined) =>
  element && getComputedStyle(element).position === "sticky"
    ? Math.max(0, element.getBoundingClientRect().bottom)
    : 0;

/**
 * The bottom of the site header's visible part, which stays stuck while the tabs and toolbar
 * scroll away on a short visual viewport; 0 on a page without it.
 */
const siteHeaderBottom = () =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue(SITE_HEADER_OFFSET_VAR)) || 0;

/** The bottom of the chrome stuck above the text: the toolbar while it sticks, else the site header. */
const stickyChromeBottom = (toolbar: HTMLElement | null | undefined) =>
  Math.max(stuckBottom(toolbar), siteHeaderBottom());

/**
 * After a rotation the text reflows to the new width and the cursor line moves, off screen or under
 * the chrome stuck above the text; once the viewports settle, the page scrolls it back into view.
 */
const revealCursorAfterRotation = (view: EditorView | null, from: ViewportGeometry, to: ViewportGeometry) => {
  if (!view?.hasFocus || from.layoutWidth === to.layoutWidth) return;
  if (!window.matchMedia(PHONE_MEDIA_QUERY).matches) return;
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main, { y: "nearest" }) });
};

/**
 * The same once a scroll up has brought the whole site header back, and with it the toolbar, whose
 * stuck top is the larger of the header's visible bottom and the visual viewport's top.
 */
const stickyChromeBottomAfterScrollUp = (toolbar: HTMLElement | null | undefined) => {
  const header = siteHeaderBottom();
  const toolbarBottom = stuckBottom(toolbar);
  if (!header) return toolbarBottom;
  const viewportTop = Math.max(0, window.visualViewport?.offsetTop ?? 0);
  const lift = Math.max(SHOWN_SITE_HEADER_PX, viewportTop) - Math.max(header, viewportTop);
  return Math.max(toolbarBottom && toolbarBottom + lift, SHOWN_SITE_HEADER_PX);
};

// No completion at all without a source: the editor's keys and behaviour stay as they were.
const mentionCompletion = (source: CompletionSource | null) =>
  source ? autocompletion({ override: [source], icons: false }) : [];

const labelAttributes = (ariaLabel: string) =>
  EditorView.contentAttributes.of({ "aria-label": ariaLabel });

/**
 * People write prose here. CodeMirror is made for code and turns these off; a plain text field has
 * them on.
 */
const proseInput = EditorView.contentAttributes.of({
  spellcheck: "true",
  autocorrect: "on",
  autocapitalize: "sentences",
});

interface UseCodemirrorConfig {
  placeholder?: string;
  ariaLabel: string;
  /** Completes `@` mentions; null for none. */
  mentionSource?: CompletionSource | null;
  /** Fixed height from the `md` breakpoint up; the minimum height below it. */
  windowheight: number;
  /** Chrome that stays stuck above the text while the page scrolls on a phone. */
  stickyToolbarRef?: React.RefObject<HTMLElement | null>;
  persistedValue: string;
  onChangeRef: React.MutableRefObject<(value: string) => void>;
  pasteHandlerRef: React.MutableRefObject<
    (event: ClipboardEvent, view: EditorView) => boolean
  >;
}

export function useCodemirror(config: UseCodemirrorConfig) {
  const {
    placeholder,
    ariaLabel,
    mentionSource = null,
    windowheight,
    stickyToolbarRef,
    persistedValue,
    onChangeRef,
    pasteHandlerRef,
  } = config;

  const viewRef = useRef<EditorView | null>(null);
  const editorMountRef = useRef<HTMLDivElement>(null);

  const stickyTop = () => stickyChromeBottom(stickyToolbarRef?.current);
  const editorSize = (phone: boolean) => (phone ? growWithContent(windowheight, stickyTop) : fixedHeight(windowheight));

  // Initialize CodeMirror
  useEffect(() => {
    if (!editorMountRef.current) return;

    const updateListener = EditorView.updateListener.of(
      (update: ViewUpdate) => {
        if (update.docChanged) {
          onChangeRef.current(update.state.doc.toString());
        }
      }
    );

    const pasteExtension = EditorView.domEventHandlers({
      paste(event, view) {
        return pasteHandlerRef.current(event, view);
      },
    });

    const unorderedRe = /^(\s*)([-*+])(\s)/;
    const orderedRe = /^(\s*)(\d+[.)])(\s)/;
    const emptyListItemRe = /^(\s{4,})([-*+])\s*$/;
    const INDENT = "    "; // 4 spaces -- minimum for sublist under "1. "

    // Enter on an empty nested list item outdents instead of exiting the list.
    // Detects parent list type (ordered/unordered) and continues accordingly.
    const enterKeymap = Prec.highest(
      keymap.of([
        {
          key: "Enter",
          run: (view) => {
            const { state } = view;
            const line = state.doc.lineAt(state.selection.main.head);
            const m = line.text.match(emptyListItemRe);
            if (m) {
              const [, indent] = m;
              const targetIndent = indent.slice(4);

              // Scan backwards to find the last parent list item at target indent level
              let marker = "- ";
              for (let ln = line.number - 1; ln >= 1; ln--) {
                const prev = state.doc.line(ln).text;
                // Check for ordered list at target indent
                const om = prev.match(
                  new RegExp(`^${targetIndent}(\\d+)[.)]\\s`)
                );
                if (om) {
                  marker = `${Number(om[1]) + 1}. `;
                  break;
                }
                // Check for unordered list at target indent
                if (new RegExp(`^${targetIndent}[-*+]\\s`).test(prev)) {
                  marker = "- ";
                  break;
                }
              }

              const insert = `${targetIndent}${marker}`;
              view.dispatch({
                changes: {
                  from: line.from,
                  to: line.from + line.text.length,
                  insert,
                },
                selection: { anchor: line.from + insert.length },
                userEvent: "input",
              });
              return true;
            }
            return false; // Let markdown keymap handle all other cases
          },
        },
      ])
    );

    const tabKeymap = keymap.of([
      {
        key: "Tab",
        run: (view) => {
          const { state } = view;
          const line = state.doc.lineAt(state.selection.main.head);
          const om = line.text.match(orderedRe);
          if (om) {
            // Ordered -> unordered sub-list: "1. text" -> "    - text"
            const markerStart = line.from + om[1].length;
            const markerEnd = markerStart + om[2].length;
            view.dispatch({
              changes: [
                { from: line.from, insert: INDENT },
                { from: markerStart, to: markerEnd, insert: "-" },
              ],
              userEvent: "input",
            });
          } else if (unorderedRe.test(line.text)) {
            view.dispatch({
              changes: { from: line.from, insert: INDENT },
              userEvent: "input",
            });
          } else {
            view.dispatch(
              state.update(state.replaceSelection("\t"), {
                scrollIntoView: true,
                userEvent: "input",
              })
            );
          }
          return true;
        },
      },
      {
        key: "Shift-Tab",
        run: (view) => {
          const { state } = view;
          const line = state.doc.lineAt(state.selection.main.head);
          if (line.text.startsWith(INDENT)) {
            view.dispatch({
              changes: { from: line.from, to: line.from + 4, insert: "" },
              userEvent: "delete",
            });
          } else if (line.text.startsWith("\t")) {
            view.dispatch({
              changes: { from: line.from, to: line.from + 1, insert: "" },
              userEvent: "delete",
            });
          }
          return true;
        },
      },
      {
        key: "Escape",
        run: (view) => {
          view.contentDOM.blur();
          return true;
        },
      },
    ]);

    const boldItalicKeymap = keymap.of([
      {
        key: "Mod-b",
        run: (view) => {
          wrapSelection(view, "**", "**");
          return true;
        },
      },
      {
        key: "Mod-i",
        run: (view) => {
          wrapSelection(view, "*", "*");
          return true;
        },
      },
      {
        key: "Mod-k",
        run: (view) => {
          const { from, to } = view.state.selection.main;
          const selected = view.state.sliceDoc(from, to);
          const replacement = `[${selected}](url)`;
          view.dispatch({
            changes: { from, to, insert: replacement },
            selection: {
              anchor: from + selected.length + 3,
              head: from + selected.length + 6,
            },
          });
          view.focus();
          return true;
        },
      },
    ]);

    const extensions = [
      // Ahead of the Enter keymap: Enter takes an open completion.
      mentionCompartment.of(mentionCompletion(mentionSource)),
      enterKeymap,
      tabKeymap,
      boldItalicKeymap,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
      ]),
      history(),
      // Autolink: bare URLs get URL nodes, which syntaxBidiIsolates keeps LTR.
      markdown({ codeLanguages: languages, extensions: [Autolink] }),
      markdownLanguage.data.of({
        closeBrackets: {
          brackets: ["(", "[", "{", "'", '"', "`", "```"],
        },
      }),
      closeBrackets(),
      bracketMatching(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      highlightActiveLine(),
      highlightSelectionMatches(),
      drawSelection(),
      dropCursor(),
      rectangularSelection(),
      crosshairCursor(),
      lightTheme,
      darkCompartment.of(isDarkMode() ? oneDark : []),
      labelCompartment.of(labelAttributes(ariaLabel)),
      proseInput,
      updateListener,
      pasteExtension,
      EditorView.lineWrapping,
      lineTextDirection,
      syntaxBidiIsolates,
      editContextCaretBounds,
      // Either size: a phone wide enough for the fixed-height editor (in landscape) opens the keyboard too.
      // Typing keeps the cursor below the chrome stuck at the top and above the on-screen keyboard.
      pageScrollIntoView(stickyTop, () => stickyChromeBottomAfterScrollUp(stickyToolbarRef?.current)),
      sizeCompartment.of(editorSize(window.matchMedia(PHONE_MEDIA_QUERY).matches)),
    ];

    if (placeholder) {
      extensions.push(cmPlaceholder(placeholder));
    }

    const state = EditorState.create({
      doc: persistedValue,
      extensions,
    });

    const view = new EditorView({
      state,
      parent: editorMountRef.current,
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Only run on mount -- all syncing via refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const phoneQuery = window.matchMedia(PHONE_MEDIA_QUERY);
    const applySize = () =>
      viewRef.current?.dispatch({
        effects: sizeCompartment.reconfigure(editorSize(phoneQuery.matches)),
      });
    phoneQuery.addEventListener("change", applySize);
    return () => phoneQuery.removeEventListener("change", applySize);
    // The query is read when it changes; windowheight is fixed per editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () =>
      followVisualViewport(window, {
        onSettle: (from, to) => revealCursorAfterRotation(viewRef.current, from, to),
      }),
    []
  );

  // Observe dark mode changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const observer = new MutationObserver(() => {
      const dark = isDarkMode();
      view.dispatch({
        effects: darkCompartment.reconfigure(dark ? oneDark : []),
      });
    });

    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: labelCompartment.reconfigure(labelAttributes(ariaLabel)),
    });
  }, [ariaLabel]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: mentionCompartment.reconfigure(mentionCompletion(mentionSource)),
    });
  }, [mentionSource]);

  // Sync persistedValue from parent (form reset, template load, cross-tab sync).
  // Only runs when the editor is NOT focused -- user typing goes through the
  // updateListener and is never overwritten by the debounced echo from PostForm.
  // Toolbar buttons don't take focus on mouse click and refocus the editor
  // after acting; they dispatch directly to CodeMirror, not through
  // persistedValue.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    if (view.hasFocus) return;

    const currentDoc = view.state.doc.toString();
    if (currentDoc === persistedValue) return;

    // Preserve cursor position (clamped to new document length)
    const { anchor, head } = view.state.selection.main;
    const newLen = persistedValue.length;
    view.dispatch({
      changes: {
        from: 0,
        to: view.state.doc.length,
        insert: persistedValue,
      },
      selection: {
        anchor: Math.min(anchor, newLen),
        head: Math.min(head, newLen),
      },
    });
  }, [persistedValue]);

  return { viewRef, editorMountRef };
}
