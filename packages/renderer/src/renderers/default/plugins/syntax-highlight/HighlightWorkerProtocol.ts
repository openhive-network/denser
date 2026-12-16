import type {MessagePort} from 'node:worker_threads';
import {Log} from '../../../../Log';
import type {GrammarLoadingHighlighter} from './SyntaxHighlighterLoader';

/**
 * A request to a highlight worker thread (ThreadHighlighter) over its synchronous port: start a
 * block, tokenize its next line, or give its HTML. The thread holds one block at a time.
 */
export type ThreadRequest = {type: 'block'; code: string; lang: string} | {type: 'line'; timeLimitMs: number} | {type: 'html'};

/**
 * A highlight worker thread's answer to a ThreadRequest: whether the block is done (to `block` and
 * `line`), the line's length (to `line`), the block's HTML (to `html`).
 */
export type ThreadResponse = {ok: true; done?: boolean; length?: number; html?: string} | {ok: false; error: string};

/** Loads grammars (Shiki names) in a highlight worker thread, over its parent port. */
export interface ThreadLoadRequest {
    id: number;
    langs: string[];
}

/** The grammars of a ThreadLoadRequest that loaded. */
export interface ThreadLoadResponse {
    id: number;
    loaded: string[];
}

/** What a highlight worker thread starts with (its `workerData`). */
export interface ThreadData {
    /** The port synchronous requests come in on and are answered on. */
    port: MessagePort;
    /** An Int32Array's buffer: the thread sets its first element to 1, and notifies, once it has answered. */
    signal: SharedArrayBuffer;
}

/** What a highlight Web Worker (WebWorkerHighlighter) is asked: to load a grammar, or to highlight a block. */
export type WebWorkerTask = {type: 'load'; lang: string} | {type: 'highlight'; code: string; lang: string; timeLimitMs: number};

/** A WebWorkerTask as sent, answered with the same `id`. */
export type WebWorkerRequest = WebWorkerTask & {id: number};

/** A highlight Web Worker's answer: whether the grammar loaded, or the block's HTML (see AsyncCodeHighlighter). */
export type WebWorkerResponse = {id: number; loaded: boolean} | {id: number; html: string | null | undefined};

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Runs `answer`, its failure answered as an error. */
export function answerRequest(answer: () => ThreadResponse): ThreadResponse {
    try {
        return answer();
    } catch (err) {
        return {ok: false, error: errorMessage(err)};
    }
}

/** Loads the grammars of `langs` into `highlighter` one after the other; resolves to those that loaded. */
export async function loadGrammars(highlighter: GrammarLoadingHighlighter, langs: Iterable<string>): Promise<string[]> {
    const loaded: string[] = [];
    for (const lang of langs) {
        try {
            if (!highlighter.hasLanguage(lang)) await highlighter.loadLanguage(lang);
            loaded.push(lang);
        } catch (err) {
            Log.log().warn({err, lang}, 'syntax-highlight-plugin: loading a grammar failed, its code blocks stay plain');
        }
    }
    return loaded;
}
