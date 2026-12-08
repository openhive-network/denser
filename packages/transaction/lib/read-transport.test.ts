import { afterEach, describe, it } from 'mocha';
import { expect } from 'chai';
import type { IReadRequest } from './read-client';
import { fetchReadTransport, MAX_READ_RESPONSE_BYTES, ReadTransportError, isNodeRequestFailure } from './read-transport';

const REQUEST: IReadRequest = {
  method: 'POST',
  endpoint: 'https://api.example',
  url: '/',
  timeout: 1000,
  responseType: 'json'
};

/** What the read client throws when `fetch` fails offline: a TypeError kept as the cause */
const offlineReadError = () =>
  new ReadTransportError(
    'Unknown request error caught (possible network or CORS error): "POST https://api.example/"',
    REQUEST,
    undefined,
    new TypeError('Failed to fetch')
  );

/** An error with wax's class name, as `instanceof` misses one from another wax instance */
const waxError = (name: string, message: string, options?: ErrorOptions) => {
  const error = new Error(message, options);
  error.name = name;
  return error;
};

describe('isNodeRequestFailure', () => {
  it("is true for the read client's failure to reach the node", () => {
    expect(isNodeRequestFailure(offlineReadError())).to.equal(true);
  });

  it("is true for wax's request timeout, also wrapped by a signer", () => {
    const timeout = waxError('WaxRequestTimeoutError', 'Request timed out');
    expect(isNodeRequestFailure(timeout)).to.equal(true);
    expect(isNodeRequestFailure(new Error('Unlock check failed', { cause: timeout }))).to.equal(true);
  });

  it('is false for an answer the node gave, and for anything else', () => {
    expect(
      isNodeRequestFailure(waxError('WaxChainApiError', 'Assert Exception: account does not exist'))
    ).to.equal(false);
    expect(isNodeRequestFailure(new TypeError('Failed to fetch'))).to.equal(false);
    expect(isNodeRequestFailure('ReadTransportError')).to.equal(false);
    expect(isNodeRequestFailure(undefined)).to.equal(false);
  });
});

describe('fetchReadTransport', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  /** A response streaming `chunks` (JSON text), recording whether the reader cancelled it. */
  const streaming = (chunks: string[], headers: Record<string, string> = {}) => {
    const encoder = new TextEncoder();
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled === chunks.length) return controller.close();
        controller.enqueue(encoder.encode(chunks[pulled]));
        pulled += 1;
      },
      cancel() {
        cancelled = true;
      }
    });
    globalThis.fetch = (async () => new Response(body, { status: 200, headers })) as typeof fetch;
    return { cancelled: () => cancelled };
  };

  it('reads a body of up to MAX_READ_RESPONSE_BYTES', async () => {
    const padding = 'x'.repeat(MAX_READ_RESPONSE_BYTES - '{"result":""}'.length);
    streaming(['{"result":"', padding, '"}']);

    const { response } = await fetchReadTransport.request(REQUEST);

    expect(response).to.deep.equal({ result: padding });
  });

  it('rejects a larger body with a transport error once it is past the cap, without reading the rest', async () => {
    const chunk = 'x'.repeat(MAX_READ_RESPONSE_BYTES / 4);
    const stream = streaming(['{"result":"', chunk, chunk, chunk, chunk, chunk, chunk, chunk, chunk, '"}']);

    const error = await fetchReadTransport.request(REQUEST).catch((e: unknown) => e);

    expect(error).to.be.instanceOf(ReadTransportError).with.property('status', 200);
    expect((error as Error).message).to.contain(`larger than ${MAX_READ_RESPONSE_BYTES} bytes`);
    expect(stream.cancelled()).to.equal(true);
  });

  it('rejects a body declaring a larger length without reading it', async () => {
    const stream = streaming(['{}'], { 'content-length': String(MAX_READ_RESPONSE_BYTES + 1) });

    const error = await fetchReadTransport.request(REQUEST).catch((e: unknown) => e);

    expect(error).to.be.instanceOf(ReadTransportError);
    expect((error as Error).message).to.contain('larger than');
    expect(stream.cancelled()).to.equal(true);
  });
});
