import type { Page, Route } from '@playwright/test';
import {
  broadcastInterceptorOf,
  type BroadcastInterceptor,
  type InterceptedBroadcast
} from '../../../../../playwright/support/broadcast/interceptor.ts';
import { FIXTURE_API_PORT } from './apiStub';
import { BROADCAST_METHODS } from './broadcastInterceptor';

/**
 * The English reason the toast gives for a node's insufficient-funds rejection (smart-signer locale): the
 * node may have taken the transaction all the same, so it does not say nothing was sent.
 */
export const BALANCE_TOO_LOW_TITLE = 'The node refused it: your balance is too low for this amount.';

/** hived's untagged adjust_balance assertion, as a node answers a transfer above the account's balance. */
const ADJUST_BALANCE_REJECTION = {
  code: -32003,
  message:
    'Assert Exception:false: Account gtg does not have sufficient funds for balance adjustment. ' +
    'Required: 2000.000 HIVE, Available: 1234.567 HIVE',
  data: {
    code: 10,
    name: 'assert_exception',
    message: 'Assert Exception',
    stack: [
      {
        // wax only parses an exception whose context has every field hived sends.
        context: {
          level: 'error',
          file: 'database.cpp',
          line: 3920,
          method: 'adjust_balance',
          hostname: '',
          thread_name: 'th_a',
          timestamp: '2026-11-12T17:00:00'
        },
        format: 'Account ${a} does not have sufficient funds for balance adjustment. Required: ${r}, Available: ${b}',
        data: { a: 'gtg', r: '2000.000 HIVE', b: '1234.567 HIVE' }
      }
    ]
  }
};

/** How a node, or a gateway in front of it, answers a broadcast it refuses */
export type BroadcastRefusal = (route: Route, rpcId: number | string | undefined) => Promise<void>;

/** A JSON-RPC error answer carrying `error` */
export const jsonRpcError =
  (error: object): BroadcastRefusal =>
  (route, rpcId) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ jsonrpc: '2.0', id: rpcId ?? 1, error })
    });

const UNIQUENESS_VIOLATION =
  'could not insert object, most likely a uniqueness constraint was violated inside index holding types: ' +
  'hive::chain::savings_withdraw_object';

/**
 * hived's answer to an object created with an id its owner already holds (chainbase's `std::logic_error`): a
 * node may answer a broadcast it took and forwarded with it all the same.
 */
export const DUPLICATE_ID_REFUSAL = jsonRpcError({
  code: -32000,
  message: UNIQUENESS_VIOLATION,
  data: {
    code: 13,
    name: 'std_exception',
    message: UNIQUENESS_VIOLATION,
    stack: [
      {
        context: {
          level: 'error',
          file: 'exception.cpp',
          line: 210,
          method: 'to_detail_string',
          hostname: '',
          thread_name: 'th_a',
          timestamp: '2026-11-12T17:00:00'
        },
        format: UNIQUENESS_VIOLATION,
        data: {}
      }
    ]
  }
});

/** hived's insufficient-funds rejection */
export const BALANCE_REJECTION = jsonRpcError(ADJUST_BALANCE_REJECTION);

/**
 * Answers every broadcast to the stub node with `refusal`, and records each one. Call after
 * `installBroadcastInterceptor`: this route runs first.
 */
export async function refuseBroadcasts(page: Page, refusal: BroadcastRefusal): Promise<BroadcastInterceptor> {
  const calls: InterceptedBroadcast[] = [];
  await page.route(
    (url) => url.hostname === '127.0.0.1' && url.port === String(FIXTURE_API_PORT),
    (route) => {
      let body: { method?: unknown; params?: unknown; id?: unknown } | null;
      try {
        body = route.request().postDataJSON();
      } catch {
        return route.fallback();
      }
      if (typeof body?.method !== 'string' || !BROADCAST_METHODS.has(body.method)) return route.fallback();
      const rpcId = typeof body.id === 'number' || typeof body.id === 'string' ? body.id : undefined;
      calls.push({ method: body.method, params: body.params, rpcId, at: Date.now() });
      return refusal(route, rpcId);
    }
  );
  return broadcastInterceptorOf(calls);
}

/**
 * Answers every broadcast to the stub node with ADJUST_BALANCE_REJECTION, as a node does for an
 * amount the client let through, and records each one. Call after `installBroadcastInterceptor`.
 */
export const rejectBroadcastsForBalance = (page: Page): Promise<BroadcastInterceptor> =>
  refuseBroadcasts(page, BALANCE_REJECTION);
