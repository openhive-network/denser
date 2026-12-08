import { useState } from 'react';

/**
 * The first `html` given for `key` since `html` was last undefined: later versions of the same
 * key's HTML (its code highlighted) leave it as it is. Undefined while `html` is.
 */
export function useFirstHtml(html: string | undefined, key: string): string | undefined {
  const [first, setFirst] = useState<{ key: string; html: string }>();
  const current = html === undefined ? undefined : first?.key === key ? first.html : html;
  // Updating state while rendering (React re-renders at once, before committing).
  if (current === undefined ? first !== undefined : first?.key !== key) {
    setFirst(current === undefined ? undefined : { key, html: current });
  }
  return current;
}
