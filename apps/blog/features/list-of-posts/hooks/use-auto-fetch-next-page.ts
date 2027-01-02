'use client';

import { useEffect } from 'react';
import { getLiteNode } from '@transaction/lib/lite-api';
import { useLiteApiInfo, usePostsNamespace } from '@/blog/features/lite-account/use-lite-api-info';

interface IAutoFetchNextPageOptions {
  /** Whether the prefetch sentinel, ahead of the end of the list, is in view. */
  prefetchInView: boolean;
  /** Whether the load-more button at the end of the list is in view. */
  inView: boolean;
  hasNextPage: boolean;
  isFetching: boolean;
  isError: boolean;
  fetchNextPage: () => unknown;
}

/**
 * Fetches the next page of a post list keyed by `usePostsNamespace()` when either the prefetch
 * sentinel or the load-more button enters view. Guarded on `isFetching`, so a single cycle can't
 * fire while any fetch is in flight (empty or short pages keep the sentinel in view and would loop
 * until the feed is exhausted), and on `isError`, so a failed page doesn't loop either.
 */
export function useAutoFetchNextPage({
  prefetchInView,
  inView,
  hasNextPage,
  isFetching,
  isError,
  fetchNextPage
}: IAutoFetchNextPageOptions): void {
  const postsNamespace = usePostsNamespace();
  const isNamespaceKnown = useLiteApiInfo() !== undefined;

  // A page's own read looks up the lite node first. The first lookup can change the namespace, and
  // with it the list's key: made during the page's fetch, it would leave the page to the old key, so
  // it goes ahead of the fetch. A later lookup can still change the key during a fetch, before
  // `isFetching` was rendered as true. Only `postsNamespace` differs then, so it is a dependency.
  useEffect(() => {
    if (!(prefetchInView || inView) || !hasNextPage || isFetching || isError) return;
    if (isNamespaceKnown) fetchNextPage();
    else void getLiteNode();
  }, [
    prefetchInView,
    inView,
    hasNextPage,
    isFetching,
    isError,
    fetchNextPage,
    isNamespaceKnown,
    postsNamespace
  ]);
}
