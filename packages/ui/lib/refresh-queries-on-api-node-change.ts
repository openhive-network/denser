import type { QueryClient } from '@tanstack/react-query';
import { onApiNodeChoiceChange, onApiNodeSwitch } from '@transaction/lib/api-node-switch';
import { forgetAllOwnLists } from '@transaction/lib/observer-lists';
import type { TApiSetId } from '@ui/config/api-set-ids';

/**
 * Once the browser's calls go to other API nodes, because the user chose others or the browser
 * switched away from a failed one, nothing read from the old nodes is kept: every query is
 * invalidated (the active ones refetch at once, the others when next used) and the stored
 * own-lists answers are dropped. Returns the unsubscribe function.
 */
export const refreshQueriesOnApiNodeChange = (queryClient: QueryClient): (() => void) => {
  // While a chosen node stays down each call may announce the same switch: refreshing on every
  // one would refetch, fail over and announce again without end. Kept per API set (the core
  // JSON-RPC switch has no set and keeps its own entry): sets whose chosen nodes are down and fall
  // back to different nodes announce in turn, and one shared memory would see a change each time.
  const switchedTo = new Map<TApiSetId | undefined, string>();
  const refresh = () => {
    forgetAllOwnLists();
    void queryClient.invalidateQueries();
  };
  const unsubscribeSwitch = onApiNodeSwitch((node, detail) => {
    if (switchedTo.get(detail?.setId) === node) return;
    switchedTo.set(detail?.setId, node);
    refresh();
  });
  const unsubscribeChoice = onApiNodeChoiceChange(() => {
    switchedTo.clear();
    refresh();
  });
  return () => {
    unsubscribeSwitch();
    unsubscribeChoice();
  };
};
