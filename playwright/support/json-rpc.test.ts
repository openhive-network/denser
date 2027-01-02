import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { APIResponse } from '@playwright/test';
import { callHiveApi, callHiveApiForReply, readJsonBody, readJsonRpcReply } from './json-rpc.ts';

const API_ENDPOINT = 'https://api.example';
const HTML_PAGE = '<html><body>429 Too Many Requests</body></html>';
const RESULT_REPLY = { id: 0, jsonrpc: '2.0', result: { name: 'gtg' } };
const ERROR_REPLY = { id: 0, jsonrpc: '2.0', error: { code: -32602, message: 'no such post' } };

const answer = (status: number, statusText: string, body: string) =>
  ({
    ok: () => status >= 200 && status < 300,
    status: () => status,
    statusText: () => statusText,
    text: async () => body,
    url: () => `${API_ENDPOINT}/`
  }) as APIResponse;

const rateLimited = () => answer(429, 'Too Many Requests', HTML_PAGE);
const replyWith = (reply: object) => answer(200, 'OK', JSON.stringify(reply));

/** A node that gives `answers` in turn, then the last one again and again. */
function scriptedNode(...answers: APIResponse[]) {
  const waits: number[] = [];
  const posts: { url: string; options: unknown }[] = [];
  const post = async (url: string, options?: unknown) =>
    answers[Math.min(posts.push({ url, options }), answers.length) - 1];
  return {
    request: { post },
    send: () => post(`${API_ENDPOINT}/`),
    wait: async (delayMs: number) => waits.push(delayMs),
    waits,
    posts
  };
}

describe('readJsonRpcReply', () => {
  it('sends again after a 429 with an HTML body and returns the answer', async () => {
    const { send, wait, waits, posts } = scriptedNode(rateLimited(), rateLimited(), replyWith(RESULT_REPLY));
    assert.deepEqual(await readJsonRpcReply(send, wait), RESULT_REPLY);
    assert.deepEqual(waits, [1000, 2000]);
    assert.equal(posts.length, 3);
  });

  it('gives up after 7 s of waits, naming the status, when every answer is a 429', async () => {
    const { send, wait, waits, posts } = scriptedNode(rateLimited());
    await assert.rejects(readJsonRpcReply(send, wait), {
      message: `${API_ENDPOINT}/ answered 429 Too Many Requests`
    });
    assert.deepEqual(waits, [1000, 2000, 4000]);
    assert.equal(posts.length, 4);
  });

  it('names the status of another error page without sending again', async () => {
    const { send, wait, posts } = scriptedNode(answer(502, 'Bad Gateway', HTML_PAGE));
    await assert.rejects(readJsonRpcReply(send, wait), { message: `${API_ENDPOINT}/ answered 502 Bad Gateway` });
    assert.equal(posts.length, 1);
  });
});

describe('readJsonBody', () => {
  it('names the status and the start of a successful answer that is not JSON', async () => {
    await assert.rejects(readJsonBody(answer(200, 'OK', HTML_PAGE)), {
      message: `${API_ENDPOINT}/ answered 200 OK with a body that is not JSON: ${HTML_PAGE}`
    });
  });
});

describe('the calls to the API node', () => {
  const configuredEndpoint = process.env.REACT_APP_API_ENDPOINT;

  beforeEach(() => {
    process.env.REACT_APP_API_ENDPOINT = API_ENDPOINT;
  });

  afterEach(() => {
    if (configuredEndpoint === undefined) delete process.env.REACT_APP_API_ENDPOINT;
    else process.env.REACT_APP_API_ENDPOINT = configuredEndpoint;
  });

  it('callHiveApi posts the JSON-RPC call again after a 429 and returns its reply', async () => {
    const { request, posts } = scriptedNode(rateLimited(), replyWith(RESULT_REPLY));
    assert.deepEqual(await callHiveApi(request, 'bridge.get_profile', { account: 'gtg' }), RESULT_REPLY);
    const call = {
      url: `${API_ENDPOINT}/`,
      options: {
        data: { id: 0, jsonrpc: '2.0', method: 'bridge.get_profile', params: { account: 'gtg' } },
        headers: { Accept: 'application/json, text/plain, */*' }
      }
    };
    assert.deepEqual(posts, [call, call]);
  });

  it('callHiveApi throws the JSON-RPC error of a failed call', async () => {
    const { request } = scriptedNode(replyWith(ERROR_REPLY));
    await assert.rejects(callHiveApi(request, 'bridge.get_post', {}), {
      message: 'bridge.get_post answered JSON-RPC error {"code":-32602,"message":"no such post"}'
    });
  });

  it('callHiveApiForReply returns the JSON-RPC error of a failed call', async () => {
    const { request } = scriptedNode(replyWith(ERROR_REPLY));
    assert.deepEqual(await callHiveApiForReply(request, 'bridge.get_post', {}), ERROR_REPLY);
  });
});
