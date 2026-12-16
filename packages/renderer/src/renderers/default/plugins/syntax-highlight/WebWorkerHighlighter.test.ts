import {expect} from 'chai';
import 'mocha';
import type {WebWorkerRequest, WebWorkerResponse} from './HighlightWorkerProtocol';
import {WebWorkerHighlighter} from './WebWorkerHighlighter';

/**
 * A stand-in for a highlight Web Worker: answers loads at once (never, when `hangsLoads`), and
 * blocks as `answer` says (never, when undefined).
 */
class FakeWorker extends EventTarget {
    public terminated = false;
    public readonly requests: WebWorkerRequest[] = [];
    private readonly answer: (code: string) => string | undefined;
    private readonly hangsLoads: boolean;

    public constructor(answer: (code: string) => string | undefined, hangsLoads = false) {
        super();
        this.answer = answer;
        this.hangsLoads = hangsLoads;
    }

    public postMessage(request: WebWorkerRequest): void {
        this.requests.push(request);
        const respond = (response: WebWorkerResponse) => setTimeout(() => !this.terminated && this.dispatchEvent(new MessageEvent('message', {data: response})), 0);
        if (request.type === 'load') {
            if (!this.hangsLoads) respond({id: request.id, loaded: true});
        } else {
            const html = this.answer(request.code);
            if (html !== undefined) respond({id: request.id, html});
        }
    }

    public terminate(): void {
        this.terminated = true;
    }
}

describe('WebWorkerHighlighter', () => {
    const start = (answer: (code: string) => string | undefined, {hangingLoadWorkers = 0, loadTimeoutMs = 1000} = {}) => {
        const workers: FakeWorker[] = [];
        const highlighter = new WebWorkerHighlighter(() => {
            const worker = new FakeWorker(answer, workers.length < hangingLoadWorkers);
            workers.push(worker);
            return worker as unknown as Worker;
        }, loadTimeoutMs);
        return {workers, highlighter};
    };

    it("loads a block's grammar in the worker once, then highlights the block there", async () => {
        const {workers, highlighter} = start((code) => `<pre>${code}</pre>`);
        expect(await highlighter.highlight('a', 'go', 100)).to.equal('<pre>a</pre>');
        expect(await highlighter.highlight('b', 'go', 100)).to.equal('<pre>b</pre>');
        expect(workers).to.have.length(1);
        expect(workers[0].requests.map(({type}) => type)).to.deep.equal(['load', 'highlight', 'highlight']);
    });

    it('ends a worker that does not answer a block in time, leaving it plain, and starts another for the next', async function () {
        this.timeout(5000);
        const {workers, highlighter} = start((code) => (code === 'stall' ? undefined : `<pre>${code}</pre>`));
        const startedAt = performance.now();
        expect(await highlighter.highlight('stall', 'go', 50)).to.equal(null);
        expect(performance.now() - startedAt).to.be.below(1000);
        expect(workers[0].terminated).to.equal(true);
        expect(await highlighter.highlight('a', 'go', 50)).to.equal('<pre>a</pre>');
        expect(workers).to.have.length(2);
    });

    it('ends a worker whose grammar load does not answer in time, leaving its block plain, and highlights the next block in another', async function () {
        this.timeout(5000);
        const {workers, highlighter} = start((code) => `<pre>${code}</pre>`, {hangingLoadWorkers: 1, loadTimeoutMs: 100});
        const startedAt = performance.now();
        const [hung, next] = await Promise.all([highlighter.highlight('a', 'go', 50), highlighter.highlight('b', 'go', 50)]);
        expect(performance.now() - startedAt).to.be.below(1000);
        expect(hung).to.equal(null);
        expect(workers[0].terminated).to.equal(true);
        expect(next).to.equal('<pre>b</pre>');
        expect(workers).to.have.length(2);
        expect(workers[1].requests.map(({type}) => type)).to.deep.equal(['load', 'highlight']);
    });

    it('leaves blocks plain when the worker cannot start', async () => {
        const highlighter = new WebWorkerHighlighter(() => {
            throw new Error('refused by the policy');
        });
        expect(await highlighter.highlight('a', 'go', 50)).to.equal(null);
    });
});
