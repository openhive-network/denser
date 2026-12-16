import {MessageChannel, type MessagePort, receiveMessageOnPort, type Worker} from 'node:worker_threads';
import {Log} from '../../../../Log';
import type {ThreadData, ThreadLoadResponse, ThreadRequest, ThreadResponse} from './HighlightWorkerProtocol';
import {
    type BlockHighlighter,
    type CodeHighlighter,
    getSyntaxHighlighter,
    HighlightStoppedError,
    setSyntaxHighlighter
} from './SyntaxHighlighterLoader';

/** Starts a highlight worker thread (HighlightWorkerThread) on `data`, transferring `transferList` to it. */
export type StartHighlightThread = (data: ThreadData, transferList: MessagePort[]) => Worker;

/**
 * The time a thread may take to answer beyond its request's own time limit: the round trip, and
 * one regex search a little over the limit. Past it, the thread is ended.
 */
const STOP_GRACE_MILLISECONDS = 50;

interface HighlightThread {
    worker: Worker;
    port: MessagePort;
    answered: Int32Array;
    loaded: Set<string>;
    /** How many loads are under way: the thread may be busy compiling a grammar, so it takes no block. */
    loading: number;
    pendingLoads: Map<number, (loaded: string[]) => void>;
}

/**
 * A CodeHighlighter that highlights in a worker thread, waiting for each of its answers: a line
 * that runs past its time limit plus STOP_GRACE_MILLISECONDS, as a single regex search of a
 * grammar can for an exponentially long time, cannot be stopped in the thread that runs it, so the
 * thread is ended (HighlightStoppedError) and another one started, loading the same grammars.
 * Until a thread has loaded them, and while it loads more, hasLanguage is false: blocks stay plain.
 * A thread that exits by itself after it loaded grammars is replaced too.
 */
export class ThreadHighlighter implements CodeHighlighter {
    private thread: HighlightThread;
    private readonly langs = new Set<string>();
    private nextLoadId = 0;

    public constructor(private readonly startThread: StartHighlightThread) {
        this.thread = this.start();
    }

    public hasLanguage(lang: string): boolean {
        return this.thread.loading === 0 && this.thread.loaded.has(lang);
    }

    public highlightBlock(code: string, lang: string): BlockHighlighter {
        let {done} = this.request({type: 'block', code, lang}, 0, lang);
        return {
            get done() {
                return done ?? true;
            },
            tokenizeNextLine: (timeLimitMs) => {
                if (done) return 0;
                const answer = this.request({type: 'line', timeLimitMs}, timeLimitMs, lang);
                done = answer.done;
                return answer.length ?? 0;
            },
            toHtml: () => this.request({type: 'html'}, 0, lang).html ?? ''
        };
    }

    /** Loads the grammars of `langs` (Shiki names); resolves true once they are loaded, false when one failed (logged). */
    public load(langs: Iterable<string>): Promise<boolean> {
        const requested = [...new Set(langs)];
        for (const lang of requested) this.langs.add(lang);
        return this.loadInto(this.thread, requested);
    }

    private request(request: ThreadRequest, timeLimitMs: number, lang: string): ThreadResponse & {ok: true} {
        const {port, answered} = this.thread;
        Atomics.store(answered, 0, 0);
        port.postMessage(request);
        if (Atomics.wait(answered, 0, 0, timeLimitMs + STOP_GRACE_MILLISECONDS) === 'timed-out') {
            Log.log().warn({lang}, 'syntax-highlight-plugin: a code block outran its time in one regex search, restarting the highlight thread');
            this.restart();
            throw new HighlightStoppedError(lang);
        }
        const answer: ThreadResponse | undefined = receiveMessageOnPort(port)?.message;
        if (!answer) throw new Error('the highlight thread gave no answer');
        if ('error' in answer) throw new Error(answer.error);
        return answer;
    }

    private start(): HighlightThread {
        const {port1, port2} = new MessageChannel();
        const signal = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
        const worker = this.startThread({port: port2, signal}, [port2]);
        const thread: HighlightThread = {worker, port: port1, answered: new Int32Array(signal), loaded: new Set(), loading: 0, pendingLoads: new Map()};
        worker.on('message', ({id, loaded}: ThreadLoadResponse) => {
            thread.pendingLoads.get(id)?.(loaded);
            thread.pendingLoads.delete(id);
        });
        worker.on('error', (err) => Log.log().warn({err}, 'syntax-highlight-plugin: the highlight thread failed'));
        worker.on('exit', () => this.onExit(thread));
        // The thread runs only for its requests: it never keeps the process alive by itself.
        worker.unref();
        port1.unref();
        return thread;
    }

    private onExit(thread: HighlightThread): void {
        const wasLoaded = thread.loaded.size > 0;
        thread.loaded.clear();
        for (const resolve of thread.pendingLoads.values()) resolve([]);
        thread.pendingLoads.clear();
        // A thread that never loaded a grammar is not replaced: its replacement would fail alike.
        if (this.thread === thread && wasLoaded) this.restart();
    }

    private restart(): void {
        const {worker} = this.thread;
        this.thread = this.start();
        void worker.terminate();
        void this.loadInto(this.thread, [...this.langs]);
    }

    private async loadInto(thread: HighlightThread, langs: string[]): Promise<boolean> {
        thread.loading++;
        thread.worker.ref();
        try {
            const loaded = await new Promise<string[]>((resolve) => {
                const id = this.nextLoadId++;
                thread.pendingLoads.set(id, resolve);
                thread.worker.postMessage({id, langs});
            });
            for (const lang of loaded) thread.loaded.add(lang);
            return langs.every((lang) => thread.loaded.has(lang));
        } finally {
            thread.loading--;
            if (thread.loading === 0) thread.worker.unref();
        }
    }
}

/**
 * Makes a ThreadHighlighter, its threads started with `startThread`, the highlighter
 * SyntaxHighlightPlugin uses (getSyntaxHighlighter), once, then loads the grammars of `langs`
 * (Shiki names) in it. Resolves true once they are loaded, false when one failed (logged).
 */
export function loadThreadHighlighter(langs: Iterable<string>, startThread: StartHighlightThread): Promise<boolean> {
    const current = getSyntaxHighlighter();
    const highlighter = current instanceof ThreadHighlighter ? current : new ThreadHighlighter(startThread);
    if (highlighter !== current) setSyntaxHighlighter(highlighter);
    return highlighter.load(langs);
}
