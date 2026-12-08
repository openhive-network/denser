import { AsyncLocalStorage } from 'node:async_hooks';
import { cache } from 'react';
import { installRenderDeadline, readRenderDeadlineMs } from '@transaction/lib/render-deadline';

/**
 * Installs the read deadline of server renders (`@transaction/lib/render-deadline`): one per request,
 * started by its first read, `DENSER_RENDER_READ_DEADLINE_S` long. React's `cache()` scopes it to the
 * request, its server components and `generateMetadata` alike. Outside a render (a route handler,
 * a server action) `cache()` keeps nothing, so each call gets a deadline of its own, longer than
 * its failover budget: no bound beyond the one it already had.
 *
 * Imported for this side effect by the root layout, so it is installed before the first page or
 * metadata of the process reads anything, and in the server components' layer, whose `cache()` is
 * the request-scoped one. A process keeps the source of the first evaluation of this module.
 */

installRenderDeadline(() => {
  const requestDeadline = cache((): AbortSignal => AbortSignal.timeout(readRenderDeadlineMs(process.env)));
  const outsideRenders = new AsyncLocalStorage<true>();
  return {
    current: () => (outsideRenders.getStore() ? undefined : requestDeadline()),
    runOutside: (fn) => outsideRenders.run(true, fn)
  };
});
