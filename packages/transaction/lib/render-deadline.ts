/**
 * The read deadline of a server render: one `AbortSignal` per request, aborted when the render's
 * reads have had their time. Every failover call of the render consults it (see the `deadline` of
 * `wrapChainWithServerFailover`): past it no attempt starts, running requests are aborted and the
 * call rejects with `ReadDeadlineError`, which `isTransportError` counts as a transport error, so a
 * page answers as on any other failed read (503 where it maps those to `ServiceUnavailableError`).
 *
 * This package is bundled for the browser as well and knows nothing of requests: the server app
 * installs where the current render's deadline comes from (`installRenderDeadline`). Until then,
 * and in the browser, no read has a deadline beyond its own failover budget.
 */

/** Default of `DENSER_RENDER_READ_DEADLINE_S`. */
const DEFAULT_RENDER_READ_DEADLINE_S = 10;

/** A read of a render whose read deadline passed before it could start or finish. */
export class ReadDeadlineError extends Error {
  constructor(readonly label: string) {
    super(`${label}: the render's read deadline passed`);
    this.name = 'ReadDeadlineError';
  }
}

export interface IRenderDeadlineSource {
  /** The read deadline of the render the caller runs in; undefined outside one. */
  current: () => AbortSignal | undefined;
  /**
   * Runs `fn` outside any render's read deadline, its asynchronous continuations included: for a
   * load many requests share, which no single request's deadline may cut short.
   */
  runOutside: <T>(fn: () => T) => T;
}

// On globalThis, not in this module: Next.js bundles this package once per layer (server
// components, SSR, instrumentation), and the server components' layer installs the source.
const REGISTRY_KEY = Symbol.for('denser.render-deadline');

const isSource = (value: unknown): value is IRenderDeadlineSource =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'current') === 'function' &&
  typeof Reflect.get(value, 'runOutside') === 'function';

const installedSource = (): IRenderDeadlineSource | undefined => {
  const source: unknown = Reflect.get(globalThis, REGISTRY_KEY);
  return isSource(source) ? source : undefined;
};

/**
 * Installs the source `create` makes as where renders take their read deadline from, unless one is
 * installed already: the installing module may be evaluated more than once in a process (once per
 * route bundle), and a second source would let a load started outside the first one's renders take
 * a request's deadline from the second.
 */
export function installRenderDeadline(create: () => IRenderDeadlineSource): void {
  if (installedSource()) return;
  Reflect.set(globalThis, REGISTRY_KEY, create());
}

/** The installed source, or one without deadlines while none is installed. */
export const renderDeadline: IRenderDeadlineSource = {
  current: () => installedSource()?.current(),
  runOutside: (fn) => {
    const source = installedSource();
    return source ? source.runOutside(fn) : fn();
  }
};

/**
 * Seconds a server render's reads may take, counted from its first read:
 * `DENSER_RENDER_READ_DEADLINE_S` (default 10), in milliseconds. A value that is not a positive
 * number falls back to the default.
 */
export function readRenderDeadlineMs(env: Record<string, string | undefined>): number {
  const value = env.DENSER_RENDER_READ_DEADLINE_S;
  const parsed = value === undefined || value.trim() === '' ? NaN : Number(value);
  return (Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RENDER_READ_DEADLINE_S) * 1000;
}

/**
 * `promise`, unless `deadline` passes first: then a `ReadDeadlineError` naming `label`, while
 * `promise` itself runs on. Without a deadline, `promise` as it is.
 */
export function settleWithin<T>(promise: Promise<T>, deadline: AbortSignal | undefined, label: string): Promise<T> {
  if (!deadline) return promise;
  if (deadline.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(new ReadDeadlineError(label));
  }
  return new Promise<T>((resolve, reject) => {
    const onPassed = () => reject(new ReadDeadlineError(label));
    deadline.addEventListener('abort', onPassed, { once: true });
    promise.then(resolve, reject).finally(() => deadline.removeEventListener('abort', onPassed));
  });
}
