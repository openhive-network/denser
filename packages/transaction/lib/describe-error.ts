/** A text form of any thrown value, for matching a node's rejection however wax rethrew it. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/** The name and message of `error`, or its type when it is no Error: what a log line may show of it. */
export function errorNameAndMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : typeof error;
}
