import {Log} from '../../../../Log';
import type {WebWorkerResponse, WebWorkerTask} from './HighlightWorkerProtocol';
import type {AsyncCodeHighlighter} from './SyntaxHighlighterLoader';

/** Starts a highlight Web Worker (HighlightWebWorker). */
export type StartHighlightWebWorker = () => Worker;

/**
 * The time a worker may take to answer beyond its block's time limit: the round trip, and one
 * regex search a little over the limit. Past it, the worker is ended.
 */
const STOP_GRACE_MILLISECONDS = 100;

/**
 * The time a worker may take to load a grammar, fetching its chunk over a slow connection
 * included. Past it, the worker is ended: one that hangs would hold every block after it.
 */
const LOAD_TIMEOUT_MILLISECONDS = 10 * 1000;

interface HighlightWorker {
    worker: Worker;
    languages: Map<string, Promise<boolean>>;
    pending: Map<number, (response: WebWorkerResponse | undefined) => void>;
}

/**
 * An AsyncCodeHighlighter that highlights in a Web Worker, a block at a time, so the page's main
 * thread never runs a grammar's regexes: a block whose answer does not come within its time limit
 * plus STOP_GRACE_MILLISECONDS ends the worker (the block stays plain, see AsyncCodeHighlighter),
 * and the next block starts another one. A grammar is loaded in the worker before its first block,
 * which its time does not count; a load that does not answer within its timeout
 * (LOAD_TIMEOUT_MILLISECONDS by default) ends the worker alike. A worker that fails leaves its
 * blocks plain.
 */
export class WebWorkerHighlighter implements AsyncCodeHighlighter {
    private current: HighlightWorker | undefined;
    private queue: Promise<unknown> = Promise.resolve();
    private nextId = 0;
    private spent = 0;

    public constructor(
        private readonly startWorker: StartHighlightWebWorker,
        private readonly loadTimeoutMs = LOAD_TIMEOUT_MILLISECONDS
    ) {}

    /** The time blocks have taken in workers so far, in milliseconds: grammar loads and waits left out. */
    public get spentMilliseconds(): number {
        return this.spent;
    }

    public highlight(code: string, lang: string, timeLimitMs: number): Promise<string | null | undefined> {
        const highlighted = this.queue.then(() => this.highlightNow(code, lang, timeLimitMs));
        this.queue = highlighted.catch(() => undefined);
        return highlighted;
    }

    private async highlightNow(code: string, lang: string, timeLimitMs: number): Promise<string | null | undefined> {
        let worker: HighlightWorker;
        try {
            worker = this.getWorker();
        } catch (err) {
            Log.log().warn({err}, 'syntax-highlight-plugin: the highlight worker could not start, its code blocks stay plain');
            return null;
        }
        if (!(await this.loadLanguage(worker, lang))) return null;
        const startedAt = performance.now();
        const response = await this.send(worker, {type: 'highlight', code, lang, timeLimitMs}, timeLimitMs + STOP_GRACE_MILLISECONDS);
        this.spent += performance.now() - startedAt;
        return response !== undefined && 'html' in response ? response.html : null;
    }

    private loadLanguage(worker: HighlightWorker, lang: string): Promise<boolean> {
        let loading = worker.languages.get(lang);
        if (!loading) {
            loading = this.send(worker, {type: 'load', lang}, this.loadTimeoutMs).then((response) => response !== undefined && 'loaded' in response && response.loaded);
            worker.languages.set(lang, loading);
            // A grammar that failed to load (logged in the worker) is tried again by its next block.
            void loading.then((loaded) => {
                if (!loaded) worker.languages.delete(lang);
            });
        }
        return loading;
    }

    private getWorker(): HighlightWorker {
        if (this.current) return this.current;
        const worker = this.startWorker();
        const current: HighlightWorker = {worker, languages: new Map(), pending: new Map()};
        worker.addEventListener('message', ({data}: MessageEvent<WebWorkerResponse>) => {
            current.pending.get(data.id)?.(data);
            current.pending.delete(data.id);
        });
        worker.addEventListener('error', (event) => {
            Log.log().warn({message: event.message}, 'syntax-highlight-plugin: the highlight worker failed, its code blocks stay plain');
            this.stop(current);
        });
        this.current = current;
        return current;
    }

    /** `task`'s answer from `worker`; undefined once `timeoutMs` passes (ending the worker) or the worker ends. */
    private send(worker: HighlightWorker, task: WebWorkerTask, timeoutMs: number): Promise<WebWorkerResponse | undefined> {
        const id = this.nextId++;
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                Log.log().warn({lang: task.lang, task: task.type}, 'syntax-highlight-plugin: the highlight worker did not answer in time, ending it');
                this.stop(worker);
            }, timeoutMs);
            worker.pending.set(id, (response) => {
                clearTimeout(timer);
                resolve(response);
            });
            worker.worker.postMessage({...task, id});
        });
    }

    private stop(worker: HighlightWorker): void {
        worker.worker.terminate();
        if (this.current === worker) this.current = undefined;
        for (const resolve of worker.pending.values()) resolve(undefined);
        worker.pending.clear();
    }
}
