import { useMemo, useRef } from 'react';

export interface RetryValue<T> {
  /**
   * The value kept for `key` by an attempt that did not succeed, else one `draw` gives, kept for the
   * next attempt until `release`. Another `key` draws anew.
   */
  take: (key: string, draw: () => T) => T;
  /** Drops the kept value, once an attempt succeeded: the next one draws anew. */
  release: () => void;
}

/**
 * A value an operation's attempt draws (a request id, an order id and expiration, a permlink), kept after
 * an attempt that did not succeed, so a retry repeats the same operation: a broadcast that may still apply
 * is then sent again as the same transaction, and cannot apply twice.
 */
export function useRetryValue<T>(): RetryValue<T> {
  const kept = useRef<{ key: string; value: T } | null>(null);
  return useMemo(
    () => ({
      take: (key, draw) => {
        if (kept.current?.key !== key) kept.current = { key, value: draw() };
        return kept.current.value;
      },
      release: () => {
        kept.current = null;
      }
    }),
    []
  );
}
