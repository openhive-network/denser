/** How many `cause` levels a node's refusal is looked for in: wax and the broadcast wrap it a few deep. */
const MAX_CAUSE_DEPTH = 5;

/**
 * hived's (chainbase's) answer to an object created with an id its owner already holds: a savings
 * withdrawal's request id, a limit order's order id.
 */
const UNIQUENESS_VIOLATION_PATTERN = /uniqueness constraint was violated/i;

/**
 * True when `error`, or a few levels deep its `cause`, is the chain refusing an operation for an id the
 * account already used. Imports nothing, so a page can tell without loading wax.
 */
export function isDuplicateIdRefusal(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    if (UNIQUENESS_VIOLATION_PATTERN.test(current.message)) return true;
    current = current.cause;
  }
  return false;
}
