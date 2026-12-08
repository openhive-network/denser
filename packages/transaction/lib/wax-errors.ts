import { WaxRequestError } from '@hiveio/wax';
import { InvalidAnswerError } from './read-client';
import { ReadTransportError, WAX_REQUEST_ERROR_NAMES } from './read-transport';
import { ReadDeadlineError } from './render-deadline';
import { CacheLoadTimeoutError } from './stale-while-revalidate-cache';

/**
 * True when an error means we could not get a usable answer from the API node — an HTTP non-2xx
 * (e.g. `429` / `5xx`), a request timeout, a network/CORS failure, or a malformed-JSON response.
 * These are surfaced by `@hiveio/wax` as the `WaxRequestError` family, and by the read client's
 * transport as `ReadTransportError`. An answer without the shape the apps read (`InvalidAnswerError`)
 * is not usable either. A server cache's load that did not settle in time
 * (`CacheLoadTimeoutError`) counts as one too: its reads got no answer, as does a read stopped by
 * its server render's read deadline (`ReadDeadlineError`).
 *
 * It is deliberately NOT true for a definitive API answer that the requested content does not
 * exist: hivemind returns "Post …/… does not exist" as an HTTP-200 JSON-RPC error, which wax
 * surfaces as a `WaxChainApiError` / `WaxAssertionError` (both extend `WaxError`, not
 * `WaxRequestError`).
 *
 * Callers use this to distinguish a transient transport failure — which should render a `5xx`
 * "service temporarily unavailable" — from genuinely-missing content, which should render a 404.
 * A transport failure must never be rendered as a 404 (misleading, and a 404 is cacheable /
 * indexable as "missing"). See hive/denser#926.
 */
export function isTransportError(error: unknown): boolean {
  if (
    error instanceof WaxRequestError ||
    error instanceof ReadTransportError ||
    error instanceof InvalidAnswerError ||
    error instanceof CacheLoadTimeoutError ||
    error instanceof ReadDeadlineError
  ) {
    return true;
  }

  // Defensive fallback: `instanceof` misses when the error crosses a duplicate `@hiveio/wax`
  // module instance (e.g. one bundled by a dependency, or after a WASM re-initialisation). The
  // wax transport-error class names are stable, so match them directly as a backstop.
  const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
  return typeof name === 'string' && WAX_REQUEST_ERROR_NAMES.has(name);
}
