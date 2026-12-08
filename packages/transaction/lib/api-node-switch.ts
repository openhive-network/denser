import type { TApiSetId } from '@ui/config/api-set-ids';

/** A switch away from a node the user chose for one API set. */
export interface IApiNodeSwitchDetail {
  setId: TApiSetId;
  /** The node the user chose, which failed. */
  selected: string;
}

type TApiNodeSwitchListener = (node: string, detail?: IApiNodeSwitchDetail) => void;

const listeners = new Set<TApiNodeSwitchListener>();

/**
 * Subscribes to the browser switching its API node after the selected one failed, e.g. to retry
 * reads that failed before the switch. `detail` is given when the failed node is one the user
 * chose for an API set. Returns the unsubscribe function.
 */
export const onApiNodeSwitch = (listener: TApiNodeSwitchListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const announceApiNodeSwitch = (node: string, detail?: IApiNodeSwitchDetail): void => {
  listeners.forEach((listener) => listener(node, detail));
};

const choiceListeners = new Set<() => void>();

/**
 * Subscribes to the user changing their choice of API nodes (on /healthchecker), after which the
 * browser's calls go to other nodes. Returns the unsubscribe function.
 */
export const onApiNodeChoiceChange = (listener: () => void): (() => void) => {
  choiceListeners.add(listener);
  return () => {
    choiceListeners.delete(listener);
  };
};

export const announceApiNodeChoiceChange = (): void => {
  choiceListeners.forEach((listener) => listener());
};
