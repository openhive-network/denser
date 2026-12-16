import {Log} from '../../../../Log';
import {finishHighlightedBlock, highlightWithin} from '../SyntaxHighlightPlugin';
import {loadGrammars, type WebWorkerRequest, type WebWorkerResponse} from './HighlightWorkerProtocol';
import {createShikiHighlighter} from './ShikiHighlighter';

/*
 * A highlight Web Worker (see WebWorkerHighlighter): Shiki off the page's main thread, which the
 * page ends when a block outruns its time inside one regex search.
 */
const highlighter = createShikiHighlighter();

function highlightBlock(code: string, lang: string, timeLimitMs: number): string | null | undefined {
    const deadline = performance.now() + timeLimitMs;
    try {
        const html = highlightWithin(highlighter, code, lang, () => deadline - performance.now());
        return html === undefined ? undefined : finishHighlightedBlock(html, code);
    } catch (err) {
        Log.log().warn({err, lang}, 'syntax-highlight-plugin: highlighting failed, the block stays plain');
        return null;
    }
}

async function answer(request: WebWorkerRequest): Promise<WebWorkerResponse> {
    if (request.type === 'load') return {id: request.id, loaded: (await loadGrammars(highlighter, [request.lang])).length > 0};
    return {id: request.id, html: highlightBlock(request.code, request.lang, request.timeLimitMs)};
}

addEventListener('message', (event: MessageEvent<WebWorkerRequest>) => {
    void answer(event.data).then((response) => postMessage(response));
});
