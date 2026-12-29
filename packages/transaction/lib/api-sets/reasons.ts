/**
 * Why a node is not used for an API set, as codes: the engine keeps a node's `reason` as one string
 * and /healthchecker shows it, so a reason of denser's own is a code the page translates
 * (`translateNodeReason` in `@ui/lib/api-sets-reasons`). Text without a code is the node's or the
 * runtime's own and is shown as it came.
 */
export const NODE_REASON_CODES = [
  /** The URL of one API, listed for another set. */
  'other_api_set_url',
  /** An API node, where the For You feed is served only at a URL of its own. */
  'not_fyp_url',
  /** The node's proxy answered that nothing serves the API; the detail is its answer. */
  'no_backend',
  /** HTTP 404 to a JSON-RPC call, without a JSON-RPC error. */
  'method_not_found',
  /** A real call was answered that the node lacks the API. */
  'api_not_found',
  /** Real calls to the node failed. */
  'calls_failed',
  /** The node did not answer and waits for its next probe; the detail is that time, in ISO form. */
  'not_probed_before',
  /** A health check got an answer it does not accept; the detail is its request. */
  'check_failed'
] as const;

export type TNodeReasonCode = (typeof NODE_REASON_CODES)[number];

export interface INodeReason {
  code: TNodeReasonCode;
  /** The value the code's text shows, for a code that has one. */
  detail: string;
}

const PREFIX = 'denser:';

/** The `reason` string the engine carries for `code`. */
export const nodeReason = (code: TNodeReasonCode, detail = ''): string => `${PREFIX}${code}:${detail}`;

/**
 * The English reasons `@hiveio/healthchecker-component`'s probes and wax's health checks word
 * themselves, with the code each stands for; the first group is the detail.
 */
const LIBRARY_REASONS: readonly (readonly [RegExp, TNodeReasonCode])[] = [
  [/^(.+: HTTP \d+), no backend$/, 'no_backend'],
  [/^HTTP 404: method not found$/, 'method_not_found'],
  [/^Validator did not pass on api: "([^"]+)": ".*"$/s, 'check_failed']
];

/** The coded reason in an engine's `reason`, or `undefined` for text to show as it came. */
export function parseNodeReason(reason: string): INodeReason | undefined {
  const code = NODE_REASON_CODES.find((known) => reason.startsWith(`${PREFIX}${known}:`));
  if (code) return { code, detail: reason.slice(PREFIX.length + code.length + 1) };
  for (const [pattern, libraryCode] of LIBRARY_REASONS) {
    const match = pattern.exec(reason);
    if (match) return { code: libraryCode, detail: match[1] ?? '' };
  }
  return undefined;
}
