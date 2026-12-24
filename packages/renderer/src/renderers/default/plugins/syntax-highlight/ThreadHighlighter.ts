import {MessageChannel, type MessagePort, receiveMessageOnPort, type Worker} from 'node:worker_threads';
import {Log} from '../../../../Log';
import type {Clock} from './HighlightBudget';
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
 * The time a thread may take to answer a 'line' beyond the line's own time limit: the round trip,
 * and one regex search a little over the limit. Past it, the thread is ended.
 */
const LINE_STOP_GRACE_MILLISECONDS = 50;

/**
 * The time a thread may take to answer a 'block' or 'html' request, which runs no grammar: well
 * over the pause a throttled container (one CPU quota period, 100 ms by default) or a garbage
 * collection adds, so only a thread that no longer answers is ended.
 */
const NO_GRAMMAR_STOP_MILLISECONDS = 500;

/**
 * At most this many threads are ended for outrunning their time per STOP_WINDOW_MILLISECONDS.
 * Each stop holds the event loop for a line's time limit plus its grace and has another core
 * reload every grammar. Ordinary code outruns its time rarely, and mostly on a cold thread, so
 * more stops come from bodies built to stall the grammars: past the limit, hasLanguage is false
 * until the window has room again, and blocks are left plain (to the browser) without a stop.
 */
const MAX_STOPS_PER_WINDOW = 4;
const STOP_WINDOW_MILLISECONDS = 60 * 1000;

/**
 * The delay before replacing a thread that exited by itself before it loaded a grammar, doubled
 * for each further one in a row, up to MAX_RESTART_DELAY_MILLISECONDS: a replacement may fail
 * alike, and should not keep a core starting threads.
 */
const FIRST_RESTART_DELAY_MILLISECONDS = 1000;
const MAX_RESTART_DELAY_MILLISECONDS = 60 * 1000;

interface HighlightThread {
    worker: Worker;
    port: MessagePort;
    answered: Int32Array;
    loaded: Set<string>;
    /** How many loads are under way: the thread may be busy compiling a grammar, so it takes no block. */
    loading: number;
    pendingLoads: Map<number, (loaded: string[]) => void>;
    /** The languages it has highlighted a block in: their grammars' nested rules are compiled. */
    warm: Set<string>;
    /** The languages it has tokenized a line in: the nested rules their blocks reached are compiled. */
    tokenized: Set<string>;
    /** Whether it was ended, or exited by itself. */
    ended: boolean;
}

/**
 * A CodeHighlighter that highlights in a worker thread, waiting for each of its answers: a line
 * that runs past its time limit plus LINE_STOP_GRACE_MILLISECONDS, as a single regex search of a
 * grammar can for an exponentially long time, cannot be stopped in the thread that runs it, so the
 * thread is ended (HighlightStoppedError, `cold` when it had not highlighted that language yet).
 * A standby thread, which loads the same grammars, takes over at once, and another standby is
 * started. While the thread highlighting has not loaded a grammar, or loads more, hasLanguage is
 * false: blocks stay plain. It is false too once MAX_STOPS_PER_WINDOW threads were ended within
 * STOP_WINDOW_MILLISECONDS. A thread that exits by itself is replaced too, after a growing delay
 * when it had loaded no grammar.
 */
export class ThreadHighlighter implements CodeHighlighter {
    private thread: HighlightThread;
    private standby: HighlightThread | undefined;
    private readonly langs = new Set<string>();
    private nextLoadId = 0;
    /** When threads were ended for outrunning their time, oldest first, within the last window. */
    private stoppedAt: number[] = [];
    /** How many threads in a row exited by themselves before loading a grammar. */
    private failedStarts = 0;
    private pendingRestart: ReturnType<typeof setTimeout> | undefined;

    /** @param clock - the clock the stops' window is read from */
    public constructor(
        private readonly startThread: StartHighlightThread,
        private readonly clock: Clock = () => performance.now()
    ) {
        this.thread = this.start();
        this.standby = this.start();
    }

    public hasLanguage(lang: string): boolean {
        return !this.stoppedTooOften() && this.thread.loading === 0 && this.thread.loaded.has(lang);
    }

    public highlightBlock(code: string, lang: string): BlockHighlighter {
        let {done} = this.request({type: 'block', code, lang}, NO_GRAMMAR_STOP_MILLISECONDS, lang);
        return {
            get done() {
                return done ?? true;
            },
            tokenizeNextLine: (timeLimitMs) => {
                if (done) return 0;
                const answer = this.request({type: 'line', timeLimitMs}, timeLimitMs + LINE_STOP_GRACE_MILLISECONDS, lang);
                this.thread.tokenized.add(lang);
                done = answer.done;
                return answer.length ?? 0;
            },
            toHtml: () => {
                const {html = ''} = this.request({type: 'html'}, NO_GRAMMAR_STOP_MILLISECONDS, lang);
                this.thread.warm.add(lang);
                return html;
            }
        };
    }

    public isWarm(lang: string): boolean {
        return this.thread.tokenized.has(lang);
    }

    /** Loads the grammars of `langs` (Shiki names); resolves true once they are loaded, false when one failed (logged). */
    public load(langs: Iterable<string>): Promise<boolean> {
        const requested = [...new Set(langs)];
        for (const lang of requested) this.langs.add(lang);
        if (this.standby) void this.loadInto(this.standby, requested);
        return this.loadInto(this.thread, requested);
    }

    private request(request: ThreadRequest, timeoutMs: number, lang: string): ThreadResponse & {ok: true} {
        const {thread} = this;
        const {port, answered} = thread;
        Atomics.store(answered, 0, 0);
        port.postMessage(request);
        if (Atomics.wait(answered, 0, 0, timeoutMs) === 'timed-out') {
            const cold = !thread.warm.has(lang);
            this.recordStop(lang, cold);
            this.end(thread);
            this.takeOver();
            this.scheduleRestart(0);
            throw new HighlightStoppedError(lang, cold);
        }
        const answer: ThreadResponse | undefined = receiveMessageOnPort(port)?.message;
        if (!answer) throw new Error('the highlight thread gave no answer');
        if ('error' in answer) throw new Error(answer.error);
        return answer;
    }

    private stoppedTooOften(): boolean {
        const windowStart = this.clock() - STOP_WINDOW_MILLISECONDS;
        while (this.stoppedAt.length > 0 && this.stoppedAt[0] <= windowStart) this.stoppedAt.shift();
        return this.stoppedAt.length >= MAX_STOPS_PER_WINDOW;
    }

    private recordStop(lang: string, cold: boolean): void {
        this.stoppedAt.push(this.clock());
        Log.log().warn({lang, cold}, 'syntax-highlight-plugin: a code block outran its time in one regex search, restarting the highlight thread');
        if (this.stoppedTooOften()) {
            Log.log().warn(
                {stops: this.stoppedAt.length, windowMs: STOP_WINDOW_MILLISECONDS},
                'syntax-highlight-plugin: the highlight thread was stopped too often, code blocks stay plain on the server until fewer stops are within the window'
            );
        }
    }

    /** Puts the standby, or else a new thread, in place of the ended thread; another standby is left to scheduleRestart. */
    private takeOver(): void {
        this.thread = this.standby ?? this.startLoading();
        this.standby = undefined;
    }

    private start(): HighlightThread {
        const {port1, port2} = new MessageChannel();
        const signal = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
        const worker = this.startThread({port: port2, signal}, [port2]);
        const thread: HighlightThread = {
            worker,
            port: port1,
            answered: new Int32Array(signal),
            loaded: new Set(),
            loading: 0,
            pendingLoads: new Map(),
            warm: new Set(),
            tokenized: new Set(),
            ended: false
        };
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

    private startLoading(): HighlightThread {
        const thread = this.start();
        void this.loadInto(thread, [...this.langs]);
        return thread;
    }

    private end(thread: HighlightThread): void {
        thread.ended = true;
        void thread.worker.terminate();
    }

    private onExit(thread: HighlightThread): void {
        const wasLoaded = thread.loaded.size > 0;
        thread.loaded.clear();
        for (const resolve of thread.pendingLoads.values()) resolve([]);
        thread.pendingLoads.clear();
        if (thread.ended) return;
        thread.ended = true;
        if (thread === this.standby) this.standby = undefined;
        else if (thread === this.thread && this.standby) this.takeOver();
        if (wasLoaded) {
            Log.log().warn('syntax-highlight-plugin: the highlight thread exited, replacing it');
            this.scheduleRestart(0);
            return;
        }
        this.failedStarts++;
        const delayMs = Math.min(FIRST_RESTART_DELAY_MILLISECONDS * 2 ** (this.failedStarts - 1), MAX_RESTART_DELAY_MILLISECONDS);
        Log.log().error(
            {failedStarts: this.failedStarts, delayMs},
            'syntax-highlight-plugin: the highlight thread exited before it loaded a grammar, replacing it after a delay'
        );
        clearTimeout(this.pendingRestart);
        this.pendingRestart = undefined;
        this.scheduleRestart(delayMs);
    }

    /** Replaces, after `delayMs`, the threads that ended: the one highlighting, and the standby. */
    private scheduleRestart(delayMs: number): void {
        if (this.pendingRestart) return;
        this.pendingRestart = setTimeout(() => {
            this.pendingRestart = undefined;
            if (this.thread.ended) this.takeOver();
            this.standby ??= this.startLoading();
        }, delayMs);
        this.pendingRestart.unref();
    }

    private async loadInto(thread: HighlightThread, langs: string[]): Promise<boolean> {
        if (thread.ended) return false;
        thread.loading++;
        thread.worker.ref();
        try {
            const loaded = await new Promise<string[]>((resolve) => {
                const id = this.nextLoadId++;
                thread.pendingLoads.set(id, resolve);
                thread.worker.postMessage({id, langs});
            });
            for (const lang of loaded) thread.loaded.add(lang);
            if (loaded.length > 0) this.failedStarts = 0;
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
