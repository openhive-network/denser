import {parentPort, workerData} from 'node:worker_threads';
import {answerRequest, loadGrammars, type ThreadData, type ThreadLoadRequest, type ThreadRequest, type ThreadResponse} from './HighlightWorkerProtocol';
import {createShikiHighlighter} from './ShikiHighlighter';
import type {BlockHighlighter} from './SyntaxHighlighterLoader';

/*
 * A highlight worker thread (see ThreadHighlighter): Shiki in a thread of its own, which its
 * parent ends when a line outruns its time inside one regex search.
 */
const {port, signal}: ThreadData = workerData;
const answered = new Int32Array(signal);
const highlighter = createShikiHighlighter();
let block: BlockHighlighter | undefined;

function answer(request: ThreadRequest): ThreadResponse {
    switch (request.type) {
        case 'block':
            block = highlighter.highlightBlock(request.code, request.lang);
            return {ok: true, done: block.done};
        case 'line': {
            if (!block) throw new Error('no block to tokenize');
            const length = block.tokenizeNextLine(request.timeLimitMs);
            return {ok: true, done: block.done, length};
        }
        case 'html':
            if (!block) throw new Error('no block to render');
            return {ok: true, html: block.toHtml()};
    }
}

port.on('message', (request: ThreadRequest) => {
    port.postMessage(answerRequest(() => answer(request)));
    Atomics.store(answered, 0, 1);
    Atomics.notify(answered, 0);
});

parentPort?.on('message', ({id, langs}: ThreadLoadRequest) => {
    void loadGrammars(highlighter, langs).then((loaded) => parentPort?.postMessage({id, loaded}));
});
