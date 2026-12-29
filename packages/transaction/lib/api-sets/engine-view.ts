import { preferredNodes, type IApiSetsConfig, type TApiSetId } from '@ui/config/api-sets';
import { nodeReason } from './reasons';
import { OPTIONAL_API_SETS, type IApiSetEngine, type IApiSetView, type TApiSetOutcome } from './router';

/** `outcome` with the reason the engine keeps for the node; without one it words its own in English. */
const withReason = (outcome: TApiSetOutcome): TApiSetOutcome =>
  'error' in outcome && outcome.message === undefined
    ? {
        ...outcome,
        message: nodeReason(outcome.error === 'apiNotFound' ? 'api_not_found' : 'calls_failed')
      }
    : outcome;

/**
 * An engine's routes: its `fallbackOrder`, the node /healthchecker shows as active first, then the
 * set's other eligible nodes, kept to the operator's preferred ones: a node of the rest of the
 * catalog is in the routes only as the user's choice for the set, so automatic failover never
 * leaves the operator's nodes (DR-006). While none of them is eligible (every probe failed, e.g. at
 * boot), the operator's nodes the engine does not know to lack the set: the calls go to those
 * anyway, behind the view's, so the routes say so. An optional set (`OPTIONAL_API_SETS`), whose
 * calls go to the routes' nodes alone, lists those behind its order as well, so its nodes the
 * engine has not learned about yet are still asked.
 */
export function createEngineView(engine: IApiSetEngine, config: IApiSetsConfig): IApiSetView {
  const selectedNode = (setId: TApiSetId): string | undefined => {
    const selection = engine.selection(setId);
    return selection === 'auto' ? undefined : selection;
  };
  return {
    nodesFor: (setId) => {
      if (!config.sets.includes(setId)) return [];
      const preferred = preferredNodes(config, setId);
      const selected = selectedNode(setId);
      const order = engine
        .fallbackOrder(setId)
        .filter((node) => node === selected || preferred.includes(node));
      if (order.length > 0 && !OPTIONAL_API_SETS.has(setId)) return order;
      const unsupported = new Set(
        engine
          .rankings(setId)
          .filter(({ state }) => state === 'unsupported')
          .map(({ node }) => node)
      );
      const usable = preferred.filter((node) => !unsupported.has(node));
      return [...new Set([...order, ...usable])];
    },
    selectedNode,
    report: (setId, node, outcome) => {
      engine.report(setId, node, withReason(outcome));
    }
  };
}
