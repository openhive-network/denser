import { createServer, type AddressInfo, type Socket } from 'node:net';
import { after, before, describe, it } from 'mocha';
import { expect } from 'chai';
import { WaxRequestError } from '@hiveio/wax';
import { createReadClient } from './read-client';
import { fetchReadTransport } from './read-transport';
import { NodeHealth } from './node-health';
import { ReadDeadlineError } from './render-deadline';
import { jsonRpcHealthKey, wrapChainWithServerFailover } from './server-failover';
import { isTransportError } from './wax-errors';

/** A read chain whose every call waits until the test settles it. */
interface IFakeChain {
  api: { bridge: { get_post: (params: unknown) => Promise<unknown> } };
  endpointUrl: string;
}

interface IPendingCall {
  node: string;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

const PRIMARY = 'https://primary';
const FALLBACK = 'https://fallback';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const setup = (deadline: AbortSignal | undefined) => {
  const calls: IPendingCall[] = [];
  const sleeps: Array<() => void> = [];
  const health = new NodeHealth();
  const makeChain = (node: string): IFakeChain => ({
    endpointUrl: node,
    api: {
      bridge: {
        get_post: () => new Promise((resolve, reject) => calls.push({ node, resolve, reject }))
      }
    }
  });
  const chain = wrapChainWithServerFailover(makeChain(PRIMARY), {
    fallbackNodes: [FALLBACK],
    createNodeChain: makeChain,
    health,
    isTransportError: (error) => error instanceof WaxRequestError,
    deadline: () => deadline,
    sleep: () => new Promise<void>((resolve) => sleeps.push(resolve))
  });
  const fireSleeps = () => sleeps.splice(0).forEach((resolve) => resolve());
  return { getPost: () => chain.api.bridge.get_post({}), calls, health, fireSleeps };
};

describe('server failover with a render read deadline', () => {
  it('passes a call through unchanged while the deadline has not passed', async () => {
    const { getPost, calls } = setup(new AbortController().signal);

    const post = getPost();
    await flush();
    calls[0].resolve({ title: 'hello' });

    expect(await post).to.deep.equal({ title: 'hello' });
    expect(calls.map(({ node }) => node)).to.deep.equal([PRIMARY]);
  });

  it('starts no attempt once the deadline has passed, and fails as a transport error', async () => {
    const controller = new AbortController();
    controller.abort();
    const { getPost, calls } = setup(controller.signal);

    const error = await getPost().catch((e: unknown) => e);

    expect(error).to.be.instanceOf(ReadDeadlineError).with.property('label', 'bridge.get_post');
    expect(isTransportError(error)).to.equal(true);
    expect(calls).to.deep.equal([]);
  });

  it('answers at the deadline while an attempt runs, and asks no other node after it', async () => {
    const controller = new AbortController();
    const { getPost, calls, health, fireSleeps } = setup(controller.signal);

    const post = getPost().catch((e: unknown) => e);
    await flush();
    controller.abort();

    expect(await post).to.be.instanceOf(ReadDeadlineError);

    // The hedge's head start ends and the stalled attempt fails afterwards: neither starts anything.
    fireSleeps();
    await flush();
    calls[0].reject(new WaxRequestError('aborted'));
    await flush();
    fireSleeps();
    await flush();

    expect(calls.map(({ node }) => node)).to.deep.equal([PRIMARY]);
    // Cut short by the deadline, the attempt says nothing about the node.
    expect(health.isDown(jsonRpcHealthKey(PRIMARY, 'bridge'))).to.equal(false);
  });

  it('does not hedge to the next node after the deadline passed', async () => {
    const controller = new AbortController();
    const { getPost, calls, fireSleeps } = setup(controller.signal);

    const post = getPost().catch((e: unknown) => e);
    await flush();
    controller.abort();
    fireSleeps();
    await flush();

    expect(await post).to.be.instanceOf(ReadDeadlineError);
    expect(calls.map(({ node }) => node)).to.deep.equal([PRIMARY]);
  });
});

/**
 * The read chain the server uses, over real sockets, with every node accepting connections and
 * never answering. A render making several reads in turn, each with its own failover budget,
 * answers once its read deadline has passed, and no read reaches a node after it.
 */
describe('a render whose API nodes all stall', function () {
  this.timeout(15_000);

  type BridgeApi = { bridge: { get_post: (params: unknown) => Promise<unknown> } };

  const DEADLINE_MS = 1_500;
  /** Allowed past the deadline for the abort and its rejection to reach the render. */
  const MARGIN_MS = 500;
  /** How many reads the render makes in turn, as the post page does (lite, then stock reads). */
  const READS = 4;

  /** A connection, and when a request reached it and it was closed. */
  interface IConnection {
    socket: Socket;
    requestedAt?: number;
    closedAt?: number;
  }

  const connections: IConnection[] = [];
  const servers = [0, 1, 2].map(() =>
    createServer((socket) => {
      const connection: IConnection = { socket };
      socket.once('data', () => (connection.requestedAt = Date.now()));
      socket.on('close', () => (connection.closedAt = Date.now()));
      connections.push(connection);
    })
  );
  let nodes: string[] = [];

  const listen = (server: ReturnType<typeof createServer>): Promise<string> =>
    new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const address: AddressInfo | string | null = server.address();
        if (typeof address === 'object' && address) resolve(`http://127.0.0.1:${address.port}`);
      });
    });

  before(async () => {
    nodes = await Promise.all(servers.map(listen));
  });

  after(async () => {
    connections.forEach(({ socket }) => socket.destroy());
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  });

  it('answers within the deadline and starts no request after it', async () => {
    const deadline = AbortSignal.timeout(DEADLINE_MS);
    const createChain = (apiEndpoint: string, timeoutMs: number) =>
      createReadClient<BridgeApi, object>({
        getConfig: () => ({
          chainId: 'beeab0de',
          apiEndpoint,
          restApiEndpoint: apiEndpoint,
          timeoutMs,
          signal: deadline
        }),
        transport: fetchReadTransport,
        restApiDefinition: {}
      });
    const chain = wrapChainWithServerFailover(createChain(nodes[0], 5_000), {
      fallbackNodes: nodes,
      createNodeChain: createChain,
      health: new NodeHealth(),
      deadline: () => deadline
    });

    const startedAt = Date.now();
    const errors: unknown[] = [];
    for (let index = 0; index < READS; index += 1) {
      const read = chain.api.bridge.get_post({ author: 'alice', permlink: 'hello' });
      errors.push(await read.catch((e: unknown) => e));
    }
    const deadlineAt = startedAt + DEADLINE_MS;
    const elapsedMs = Date.now() - startedAt;
    await new Promise((resolve) => setTimeout(resolve, MARGIN_MS));

    expect(elapsedMs).to.be.at.least(DEADLINE_MS - 50).and.below(DEADLINE_MS + MARGIN_MS);
    for (const error of errors) expect(error).to.be.instanceOf(ReadDeadlineError);
    // The fetch client may open a spare connection once a request is aborted; it carries no request.
    const requests = connections.filter(({ requestedAt }) => requestedAt !== undefined);
    expect(requests).to.have.length.greaterThan(0);
    for (const { requestedAt, closedAt } of requests) {
      expect(requestedAt).to.be.below(deadlineAt);
      // Aborted at the deadline rather than left to the request timeout.
      expect(closedAt).to.be.a('number').and.below(deadlineAt + MARGIN_MS);
    }
  });
});
