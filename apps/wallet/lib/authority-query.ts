import type { QueryObserverResult } from '@tanstack/react-query';

/**
 * How the account's authority is read: once, and again only after it was invalidated (by an update
 * of it, or by a change of API node), also when the page mounts after that. Edits are made to the
 * copy read, so it is not replaced on focus.
 */
export const AUTHORITY_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  refetchOnReconnect: true,
  staleTime: Infinity
} as const;

/**
 * Whether the authority is still being read: on the first read, and while an invalidated copy is
 * read again, so the old copy is neither edited nor signed.
 */
export const isReadingAuthority = ({
  isPending,
  isFetching,
  isStale
}: Pick<QueryObserverResult, 'isPending' | 'isFetching' | 'isStale'>): boolean => isPending || (isFetching && isStale);
