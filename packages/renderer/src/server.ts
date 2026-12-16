import {HIGHLIGHT_LANGUAGES} from './renderers/default/plugins/syntax-highlight/SyntaxHighlightLanguages';
import {startHighlightThread} from './renderers/default/plugins/syntax-highlight/startHighlightThread';
import {loadThreadHighlighter} from './renderers/default/plugins/syntax-highlight/ThreadHighlighter';

/**
 * Starts the server's highlight worker thread (ThreadHighlighter), once, and makes it the
 * highlighter SyntaxHighlightPlugin uses, then loads the grammars of `langs` (Shiki names, every
 * grammar by default) in it, each compiled on a short sample. Until they are loaded, their blocks
 * stay plain. Resolves true once they are, false when one failed to load (logged).
 */
export function loadSyntaxHighlighter(langs: Iterable<string> = Object.values(HIGHLIGHT_LANGUAGES)): Promise<boolean> {
    return loadThreadHighlighter(langs, startHighlightThread);
}
