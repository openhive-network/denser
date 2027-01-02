'use client';

import NoDataError from '@/blog/components/no-data-error';
import LoadMoreError from '@/blog/components/load-more-error';
import PostList from '@/blog/features/list-of-posts/posts-loader';
import { loadCardEntries } from '@/blog/features/list-of-posts/lib/card-entry';
import { PER_PAGE } from '@/blog/features/search/lib/utils';
import { useTranslation } from '@/blog/i18n/client';
import { TRENDING_PATH } from '@/blog/lib/home-page';
import { DEFAULT_PREFERENCES, Preferences } from '@/blog/lib/utils';
import { StaleTime } from '@/blog/lib/react-query';
import { useSSREffectiveObserver, useInitialPosts } from '@/blog/components/observer-provider';
import { useEffectiveObserver } from '@/blog/components/hooks/use-effective-observer';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { getAccountPosts } from '@transaction/lib/bridge-api';
import { Entry } from '@hive/common-hiveio-packages/wax';
import { Link, PostListSkeleton } from '@hive/ui';
import userIllegalContent from '@ui/config/lists/user-illegal-content';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { useInView } from 'react-intersection-observer';
import { useStorageWithTTL } from '@ui/hooks/useStorageWithTTL';
import { StorageTTL } from '@ui/lib/storage-with-ttl';
import { QueryTypes } from './lib/utils';
import { usePostsNamespace } from '@/blog/features/lite-account/use-lite-api-info';
import { authorDisplayName, postAuthorFromParam } from '@/blog/features/lite-account/lite-did';

const PostsContent = ({ query }: { query: QueryTypes }) => {
  const params = useParams<{ param: string }>();
  const username = postAuthorFromParam(params?.param) ?? '';
  const legalBlockedUser = userIllegalContent.includes(username);
  const ssrObserver = useSSREffectiveObserver();
  const initialPosts = useInitialPosts();
  const { ref, inView } = useInView();
  // Create a separate ref for prefetching - triggers earlier than the main ref
  const { ref: prefetchRef, inView: prefetchInView } = useInView({
    // Start prefetching when element is 1500px from entering viewport
    rootMargin: '1500px 0px',
    // Only trigger once per element
    triggerOnce: false
  });
  const { t } = useTranslation('common_blog');
  const { user, isHydrated } = useUserClient();
  const observers = useEffectiveObserver();
  // Use SSR observer before hydration to match prefetched cache keys,
  // then switch to client observer (which should be the same value for logged-in users).
  // "feed" lists the posts of accounts the user follows, so it always sends the username.
  // A guest's lite account observes its reads too, so its mutes apply.
  const clientObserver = observers.liteObserver ?? (query === 'feed' ? observers.observer : observers.effectiveObserver);
  const observer = isHydrated ? clientObserver : ssrObserver;
  // The server read its posts as ssrObserver; another observer (e.g. after a list change) fetches its own
  const seedPosts = observer === ssrObserver ? initialPosts : null;
  const [preferences] = useStorageWithTTL<Preferences>(
    user.username ? `user-preferences-${user.username}` : '',
    DEFAULT_PREFERENCES,
    StorageTTL.PERMANENT
  );

  const postsNamespace = usePostsNamespace();
  const { data, isFetching, isFetchingNextPage, fetchNextPage, hasNextPage, isError, isPending } =
    useInfiniteQuery({
      queryKey: ['accountEntriesInfinite', username, query, observer, postsNamespace],
      queryFn: async ({ pageParam }: { pageParam: Pick<Entry, 'author' | 'permlink'> | undefined }) => {
        return await loadCardEntries(
          getAccountPosts(query, username, observer, pageParam?.author, pageParam?.permlink)
        );
      },
      getNextPageParam: (lastPage) => {
        if (lastPage && lastPage.length === PER_PAGE) {
          return {
            author: lastPage[lastPage.length - 1].author,
            permlink: lastPage[lastPage.length - 1].permlink
          };
        }
      },
      initialPageParam: undefined,
      enabled: Boolean(username),
      // Server-fetched data passed directly via context, bypassing Hydrate/dehydrate
      initialData: seedPosts ? { pages: [seedPosts], pageParams: [undefined] } : undefined,
      initialDataUpdatedAt: seedPosts ? Date.now() : undefined,
      staleTime: StaleTime.MEDIUM
    });

  // Auto-fetch the next page when either the prefetch sentinel (1500px ahead)
  // or the load-more button enters view. Guard on !isFetching so a single cycle
  // can't fire while any fetch is in flight — otherwise empty/short pages keep
  // the sentinel in view and we'd loop until exhausting the feed.
  useEffect(() => {
    // Skip auto-fetch while the query is in an error state — otherwise a failed
    // fetchNextPage would loop forever as long as the sentinel stays in view.
    if ((prefetchInView || inView) && hasNextPage && !isFetching && !isError) {
      fetchNextPage();
    }
  }, [prefetchInView, inView, hasNextPage, isFetching, isError, fetchNextPage]);

  // Calculate total posts to determine when to show prefetch trigger
  const totalPosts = data?.pages?.reduce((acc, page) => acc + (page?.length || 0), 0) || 0;

  const getNoContentMessage = () => {
    const name = authorDisplayName(username);
    if (query === 'posts' || query === 'comments')
      return t('user_profile.no_posts_yet', { username: name });
    if (query === 'payout') return t('user_profile.no_pending_payouts');
    if (query === 'replies') return t('user_profile.no_replies_yet', { username: name });
    if (query === 'feed') return t('user_profile.empty_feed_not_following');
    return t('user_profile.no_blogging_yet', { username: name });
  };

  // Only replace the whole list when there is nothing to show. A failed
  // fetchNextPage leaves earlier pages in `data` — keep them and show an
  // inline retry at the bottom instead (see LoadMoreError below).
  if (isError && !data?.pages?.length) return <NoDataError />;

  if (isPending || (isFetching && !data?.pages?.[0]?.length)) {
    return <PostListSkeleton count={4} />;
  }

  return !legalBlockedUser ? (
    <>
      {data && data.pages ? (
        <>
          {data.pages[0]?.length !== 0 ? (
            data.pages.map((page, pageIndex) => {
              return page ? (
                <div key={`page-${pageIndex}`}>
                  <PostList
                    data={page}
                    key={`x-${pageIndex}`}
                    nsfwPreferences={preferences.nsfw}
                    testFilter="profile-blog-list"
                    prioritizeLeadingImages={pageIndex === 0}
                  />
                  {/* Add prefetch trigger before the last page, when we have more than one page */}
                  {pageIndex === data.pages.length - 1 && totalPosts > 10 && (
                    <div ref={prefetchRef} className="h-1 w-full" aria-hidden="true" />
                  )}
                </div>
              ) : null;
            })
          ) : (
            <div
              className="border-card-empty-border mt-12 border-2 border-solid bg-card-noContent px-4 py-6 text-sm"
              data-testid="user-has-not-started-blogging-yet"
            >
              {getNoContentMessage()}
              {query === 'feed' ? (
                <Link href={TRENDING_PATH} className="mt-4 block w-fit text-destructive hover:underline">
                  {t('for_you_feed.go_to_trending')}
                </Link>
              ) : null}
            </div>
          )}
          <div>
            {isError ? (
              <LoadMoreError onRetry={() => fetchNextPage()} isRetrying={isFetchingNextPage} />
            ) : (
              <button ref={ref} onClick={() => fetchNextPage()} disabled={!hasNextPage || isFetchingNextPage}>
                {isFetchingNextPage && data.pages.length > 0 ? (
                  <div>{t('global.loading_more')}</div>
                ) : hasNextPage ? (
                  t('user_profile.load_newer')
                ) : data.pages[0] && data.pages[0].length > 0 ? (
                  t('user_profile.nothing_more_to_load')
                ) : null}
              </button>
            )}
          </div>
          <div>{isFetching && !isFetchingNextPage && !isError ? t('user_profile.background_updating') : null}</div>
        </>
      ) : null}
    </>
  ) : (
    <div className="p-10">{t('global.unavailable_for_legal_reasons')}</div>
  );
};

export default PostsContent;
