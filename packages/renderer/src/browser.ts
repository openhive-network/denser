import {startHighlightWebWorker} from './renderers/default/plugins/syntax-highlight/startHighlightWebWorker';
import {WebWorkerHighlighter} from './renderers/default/plugins/syntax-highlight/WebWorkerHighlighter';

export type {WebWorkerHighlighter} from './renderers/default/plugins/syntax-highlight/WebWorkerHighlighter';

/** A highlighter for SyntaxHighlightPlugin.cacheHighlighted that highlights in a Web Worker. */
export function createWebWorkerHighlighter(): WebWorkerHighlighter {
    return new WebWorkerHighlighter(startHighlightWebWorker);
}
