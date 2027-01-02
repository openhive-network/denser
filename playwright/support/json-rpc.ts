/**
 * How the live tests read the Hive API: every JSON-RPC call a test sends itself goes through
 * `callHiveApi` (or `callHiveApiForReply`), and every JSON answer the page received through
 * `readJsonBody`, so that an error page of the node is reported by its HTTP status.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { APIRequestContext, APIResponse } from '@playwright/test';

// The live API node answers a burst of requests with 429 and an HTML body. The waits before each
// retry (7 s in all) leave room for several reads in one 60 s test.
const RATE_LIMIT_RETRY_DELAYS_MS = [1000, 2000, 4000];
const HTTP_TOO_MANY_REQUESTS = 429;
const BODY_EXCERPT_LENGTH = 100;

/** What an answer to a test's own request and one the page received have in common. */
type HttpAnswer = Pick<APIResponse, 'ok' | 'status' | 'statusText' | 'text' | 'url'>;
type ApiRequest = Pick<APIRequestContext, 'post'>;

/**
 * The JSON body of `response`. Throws with the HTTP status when it is an error answer or its body
 * is not JSON.
 */
export async function readJsonBody(response: HttpAnswer) {
  const answered = `${response.url()} answered ${response.status()} ${response.statusText()}`.trimEnd();
  if (!response.ok()) throw new Error(answered);
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch (error) {
    throw new Error(`${answered} with a body that is not JSON: ${body.slice(0, BODY_EXCERPT_LENGTH)}`, {
      cause: error
    });
  }
}

/**
 * The JSON-RPC reply to `send`, holding either a `result` or an `error`. The request is sent again
 * after each delay while the API answers 429; any other error page throws as in `readJsonBody`.
 */
export async function readJsonRpcReply(
  send: () => Promise<HttpAnswer>,
  wait: (delayMs: number) => Promise<unknown> = sleep
) {
  let response = await send();
  for (const delayMs of RATE_LIMIT_RETRY_DELAYS_MS) {
    if (response.status() !== HTTP_TOO_MANY_REQUESTS) break;
    await wait(delayMs);
    response = await send();
  }
  return readJsonBody(response);
}

/**
 * The reply of the API node under test to `method`, for a test that handles a JSON-RPC `error`
 * itself.
 */
export async function callHiveApiForReply(request: ApiRequest, method: string, params: object) {
  return readJsonRpcReply(() =>
    request.post(`${process.env.REACT_APP_API_ENDPOINT}/`, {
      data: { id: 0, jsonrpc: '2.0', method, params },
      headers: { Accept: 'application/json, text/plain, */*' }
    })
  );
}

/** As `callHiveApiForReply`, but throws the JSON-RPC error of a failed call. */
export async function callHiveApi(request: ApiRequest, method: string, params: object) {
  const reply = await callHiveApiForReply(request, method, params);
  if (reply.error) throw new Error(`${method} answered JSON-RPC error ${JSON.stringify(reply.error)}`);
  return reply;
}
