'use client';

import dynamic from 'next/dynamic';
import BasePathLink from '@/blog/components/base-path-link';
import DialogLogin from '@/blog/components/dialog-login';
import { useFollowListQuery } from '@/blog/components/hooks/use-follow-list';
import { usePinMutation, useUnpinMutation } from '@/blog/components/hooks/use-pin-mutations';
import NoDataError from '@/blog/components/no-data-error';
import OptimisticStatusBanner from '@/blog/components/optimistic-status-banner';
import PendingIndexingMessage from '@/blog/components/pending-indexing-message';
import ChangeTitleDialog from '@/blog/features/community-profile/change-title-dialog';
import DetailsCardHover from '@/blog/features/list-of-posts/details-card-hover';
import ReblogTrigger from '@/blog/features/list-of-posts/reblog-trigger';
import { useRebloggedByQuery } from '@/blog/features/list-of-posts/hooks/use-reblogged-by-query';
import { useDeletePostMutation } from '@/blog/features/post-editor/hooks/use-post-mutation';
import PostingLoader from '@/blog/features/post-editor/posting-loader';
import { ReplyTextbox } from '@/blog/features/post-editor/reply-textbox';
import LiteReplyTrigger from '@/blog/features/lite-account/lite-reply-trigger';
import { liteDeletedPostDestination, liteL1Author } from '@/blog/features/lite-account/lite-ownership';
import { LiteOwnerActions } from '@/blog/features/lite-account/lite-owner-actions';
import { useReopenReplyAfterSignIn } from '@/blog/features/lite-account/use-lite-sign-in-handoff';
import { LiteTombstoneNotice } from '@/blog/features/lite-account/lite-tombstone-notice';
import { useIsLiteTombstone } from '@/blog/features/lite-account/use-lite-owner';
import { postAuthorFromParam } from '@/blog/features/lite-account/lite-did';
import { usePostsNamespace } from '@/blog/features/lite-account/use-lite-api-info';
import { AlertDialogFlag } from '@/blog/features/post-rendering/alert-window-flag';
import CommentsSection from '@/blog/features/post-rendering/comments-section';
import ContextLinks from '@/blog/features/post-rendering/context-links';
import DetailsCardVoters from '@/blog/features/post-rendering/details-card-voters';
import FlagIcon from '@/blog/features/post-rendering/flag-icon';
import MutePostDialog from '@/blog/features/post-rendering/mute-post-dialog';
import PostBodySection from '@/blog/features/post-rendering/post-body-section';
import { parseCommentSort, sortDiscussion } from '@/blog/features/post-rendering/lib/paginate-discussion';
import { useDiscussionUpvotes } from '@/blog/features/post-rendering/hooks/use-discussion-upvotes';
import { paginateDiscussion } from '@/blog/features/post-rendering/lib/paginate-threads';
import { PostDeleteDialog } from '@/blog/features/post-rendering/post-delete-dialog';
import { SharePost } from '@/blog/features/post-rendering/share-post-dialog';
import FacebookShare from '@/blog/features/post-rendering/share-post-facebook';
import LinkedInShare from '@/blog/features/post-rendering/share-post-linkedin';
import RedditShare from '@/blog/features/post-rendering/share-post-reddit';
import TwitterShare from '@/blog/features/post-rendering/share-post-twitter';
import UserInfo from '@/blog/features/post-rendering/user-info';
import { UserPopoverCard } from '@/blog/features/post-rendering/user-popover-card';
import AnimatedList from '@/blog/features/suggestions-posts/animated-tab';
import SuggestionsList from '@/blog/features/suggestions-posts/list';
import { Trans, useTranslation } from '@/blog/i18n/client';
import { postContainerClasses } from '@/blog/lib/post-layout-classes';
import { sitePath } from '@/blog/lib/site-path';
import { useEffectiveObserver } from '@/blog/components/hooks/use-effective-observer';
import { getBasePath } from '@ui/lib/path-utils';
import { useQuery } from '@tanstack/react-query';
import { getCommunity, getDiscussion, getListCommunityRoles, getPost } from '@transaction/lib/bridge-api';
import { Entry, IFollowList } from '@hive/common-hiveio-packages/wax';
import { getHiveSenseStatus, getSimilarPosts } from '@transaction/lib/hivesense-api';
import { isRenderableSearchEntry } from '@transaction/lib/hivesense-search';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Badge } from '@ui/components/badge';
import { Button } from '@ui/components/button';
import { Icons } from '@ui/components/icons';
import { Label } from '@ui/components/label';
import Loading from '@ui/components/loading';
import TimeAgo from '@ui/components/time-ago';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@ui/components/tooltip';
import dmcaList from '@ui/config/lists/dmca-list';
import dmcaUserList from '@ui/config/lists/dmca-user-list';
import gdprUserList from '@ui/config/lists/gdpr-user-list';
import userIllegalContent from '@ui/config/lists/user-illegal-content';
import { isCompromisedAccount } from '@ui/config/lists/compromised-accounts';
import { handleError } from '@ui/lib/handle-error';
import { useQueryErrorEffect } from '@ui/hooks/use-query-error-effect';
import { buildSafePath } from '@ui/lib/sanitize-url';
import { Clock, Link2, ShieldCheck, ShieldOff } from 'lucide-react';
import { Link } from '@hive/ui';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleSpinner } from '@ui/components/circle-spinner';
import { useStorageWithTTL } from '@ui/hooks/useStorageWithTTL';
import { StorageTTL } from '@ui/lib/storage-with-ttl';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import VotesComponentWrapper from '@/blog/features/votes/votes-component-wrapper';
import { useVoteCount } from '@/blog/features/post-rendering/hooks/use-vote-count';
import { isCommunity } from '@ui/lib/utils';
import {
  useSSRObserver,
  useSSREffectiveObserver,
  useInitialPostData,
  useInitialDiscussion,
  useInitialCommunity,
  useInitialCommunityRoles,
  useInitialFollowList
} from '@/blog/components/observer-provider';
import { StaleTime } from '@/blog/lib/react-query';
import { useLocale } from '@ui/components/locale-context';
import { formatDateTime, formatDollars, joinSentences } from '@ui/lib/locale-format';

// The post editor (its form schema and transaction helpers) is needed only when editing the post.
const PostForm = dynamic(() => import('@/blog/features/post-editor/post-form'), { ssr: false });
const LiteEditForm = dynamic(() => import('@/blog/features/lite-account/lite-edit-form').then((m) => m.LiteEditForm), {
  ssr: false
});
// The guest reply box signs with @hiveio/lite-account's crypto; load it only when a guest opens a reply.
const LiteReplyBox = dynamic(() => import('@/blog/features/lite-account/lite-reply-box').then((m) => m.LiteReplyBox), {
  ssr: false
});

// Stable empty fallback for mutedList — an inline [] would create a new reference
// every render and invalidate mutedList-dependent useMemo in the comments tree.
const EMPTY_MUTED_LIST: IFollowList[] = [];

const PostContent = () => {
  const searchParams = useSearchParams();
  const params = useParams<{ param: string; p2: string; permlink: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const commentSort = searchParams?.get('sort') || 'trending';
  const author = postAuthorFromParam(params?.p2) ?? '';
  const category = params?.param ?? '';
  const permlink = params?.permlink ?? '';
  const { user, isHydrated } = useUserClient();
  const ssrObserver = useSSRObserver();
  const ssrEffectiveObserver = useSSREffectiveObserver();
  const initialPostData = useInitialPostData();
  const initialDiscussion = useInitialDiscussion();
  const initialCommunity = useInitialCommunity();
  const initialCommunityRoles = useInitialCommunityRoles();
  const initialMutedList = useInitialFollowList();
  // Use SSR observer before hydration to match prefetched cache keys,
  // then switch to client observer (which should be the same value for logged-in users)
  const {
    observer: clientObserver,
    effectiveObserver: clientEffectiveObserver,
    liteObserver
  } = useEffectiveObserver();
  const communityObserver = isHydrated ? clientObserver : ssrObserver;
  // Suggestion reads; community reads use the username
  const accountObserver = isHydrated ? clientEffectiveObserver : ssrEffectiveObserver;
  // Post and discussion reads: a guest's lite account where it has one, so its mutes apply
  const observer = isHydrated ? (liteObserver ?? clientEffectiveObserver) : ssrEffectiveObserver;
  // Use empty key when user is not logged in to disable storage hooks
  const replyStorageId = user.username ? `replybox-/${author}/${permlink}-${user.username}` : '';
  const editStorageId = user.username ? `editbox-/${author}/${permlink}-${user.username}` : '';

  const { t } = useTranslation('common_blog');

  const { locale } = useLocale();
  // Reply box state and drafts expire after 30 days
  // Empty key disables the hook entirely, preventing garbage entries
  const [storedReply, storeReply, removeReply] = useStorageWithTTL<boolean>(
    replyStorageId,
    false,
    StorageTTL.UI_STATE
  );
  const [storedEdit, storeEdit, removeEdit] = useStorageWithTTL<boolean>(
    editStorageId,
    false,
    StorageTTL.UI_STATE
  );
  const [storedComment] = useStorageWithTTL<string>(
    user.username ? `replyTo-/${author}/${permlink}-${user.username}` : '',
    '',
    StorageTTL.DRAFT
  );

  // Guests have no storage key (see replyStorageId), so the lite reply box keeps its
  // open/closed state in memory instead.
  const [guestReply, setGuestReply] = useState(false);
  const [liteEdit, setLiteEdit] = useState(false);
  // Use stored values directly - no useState needed
  // This ensures proper hydration and cross-tab sync
  const reply = user.isLoggedIn ? storedReply : guestReply;
  const setReply = useCallback(
    (value: boolean) => {
      if (!user.isLoggedIn) {
        setGuestReply(value);
      } else if (value) {
        storeReply(true);
      } else {
        removeReply();
      }
    },
    [user.isLoggedIn, storeReply, removeReply]
  );

  const edit = storedEdit;
  const setEdit = useCallback(
    (value: boolean | ((prev: boolean) => boolean)) => {
      const newValue = typeof value === 'function' ? value(storedEdit) : value;
      if (newValue) {
        storeEdit(true);
      } else {
        removeEdit();
      }
    },
    [storedEdit, storeEdit, removeEdit]
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [commentsPage, setCommentsPage] = useState(1);
  const [filteringEnabled, setFilteringEnabled] = useState(true);
  const [filterTooltipOpen, setFilterTooltipOpen] = useState(false);
  const filterTooltipContentRef = useRef<HTMLDivElement>(null);
  const postInCommunity = isCommunity(category);
  // The server read the post as ssrEffectiveObserver; another observer (e.g. after an account switch) fetches its own
  const seedPostData = observer === ssrEffectiveObserver ? initialPostData : null;
  const postsNamespace = usePostsNamespace();
  const postQuery = useQuery({
    queryKey: ['postData', author, permlink, observer, postsNamespace],
    queryFn: () => getPost(author, permlink, observer),
    enabled: !!author && !!permlink,
    initialData: seedPostData ?? undefined,
    initialDataUpdatedAt: seedPostData ? Date.now() : undefined,
    staleTime: StaleTime.MEDIUM
  });
  const { data: postData, isPending: postIsLoading } = postQuery;
  const openReply = useCallback(() => setReply(true), [setReply]);
  useReopenReplyAfterSignIn(postData?.author ?? '', permlink, user.isLoggedIn, openReply);
  const liteTombstone = useIsLiteTombstone(postData);
  useQueryErrorEffect(postQuery, (error) => {
    handleError(error, { method: 'getPost', params: { author, permlink, observer } });
  });
  // A listed post is seeded without its body; an editor opened on it fetches the post for the body
  const bodyWithheld = !!postData?._bodyWithheld;
  const postVoteCount = useVoteCount(postData);
  const editorOpen = edit || liteEdit;
  const { refetch: refetchPost } = postQuery;
  useEffect(() => {
    if (editorOpen && bodyWithheld) void refetchPost();
  }, [editorOpen, bodyWithheld, refetchPost]);
  const awaitingBody = editorOpen && bodyWithheld && !postQuery.isError;
  const compromisedAuthor = !!postData?.author && isCompromisedAccount(postData.author);
  const [mutedPost, setMutedPost] = useState<boolean>(postData?.stats?.gray || compromisedAuthor);
  // Single reblog query shared by header and footer ReblogTrigger components
  const { data: isReblogged } = useRebloggedByQuery(
    postData?.author ?? '',
    postData?.permlink ?? '',
    user.username
  );
  const userFromGDPR = gdprUserList.some((e) => e === postData?.author);

  const crossedPost =
    Array.isArray(postData?.json_metadata?.tags) && postData.json_metadata.tags.includes('cross-post');
  const legalBlockedUser = userIllegalContent.some((e) => e === postData?.author);
  const copyRightCheck = dmcaList.includes(pathname ?? '');
  const { data: crossPostData } = useQuery({
    queryKey: [
      'postData',
      postData?.json_metadata?.original_author,
      postData?.json_metadata?.original_permlink,
      observer,
      postsNamespace
    ],
    queryFn: () =>
      getPost(postData?.json_metadata?.original_author, postData?.json_metadata?.original_permlink, observer),
    enabled: crossedPost
  });
  // A cross-post shows the body of another post under that post's author. The compromised-accounts
  // list and the muting of that post apply to the body it lends, not only those of the cross-poster.
  const bodyAuthor = crossPostData?.author ?? postData?.author ?? '';
  const compromisedBodyAuthor =
    compromisedAuthor || (!!crossPostData?.author && isCompromisedAccount(crossPostData.author));
  const hiddenByDefault =
    (postData?.stats?.gray ?? false) || (crossPostData?.stats?.gray ?? false) || compromisedBodyAuthor;
  // The API answers an unmuted post with muted_reasons [], so the original's reasons count only when it is muted.
  const bodyMutedReasons = crossPostData?.stats?.gray
    ? crossPostData.stats.muted_reasons
    : postData?.stats?.muted_reasons;

  // The header's HiveSense probe, shared through its query key
  const { data: hiveSenseAvailable } = useQuery({
    queryKey: ['hivesense-api'],
    queryFn: () => getHiveSenseStatus(),
    enabled: user.isLoggedIn,
    refetchOnWindowFocus: false,
    refetchOnMount: false
  });
  // Signed-in readers only: crawlers are never signed in, and similar posts are hivesense's costliest call
  const { data: similarPosts } = useQuery({
    queryKey: ['suggestions', author, permlink, accountObserver, hiveSenseAvailable],
    queryFn: async () => {
      const results = await getSimilarPosts({
        author,
        permlink,
        observer: accountObserver,
        result_limit: 10, // Only get 10 suggestions
        full_posts: 10, // Get all as full posts
        hiveSenseAvailable: hiveSenseAvailable === true
      });

      const fullPosts = results?.posts.filter((post): post is Entry => isRenderableSearchEntry(post)) ?? [];
      return results && fullPosts.length > 0 ? { source: results.source, posts: fullPosts } : null;
    },
    enabled: user.isLoggedIn && hiveSenseAvailable !== undefined
  });
  // A disabled query keeps its cached data, so a reader who signs out must not see it
  const suggestionData = user.isLoggedIn ? similarPosts?.posts : null;
  // A lexical (BM25) list is not presented under the semantic list's title
  const suggestionsTitle =
    similarPosts?.source === 'text'
      ? t('post_content.suggestions.related_posts')
      : t('post_content.suggestions.you_might_also_like');
  const useCommunityInitialData = initialCommunity && communityObserver === ssrObserver;
  const communityQuery = useQuery({
    queryKey: ['community', category, communityObserver],
    queryFn: () => getCommunity(category, communityObserver),
    enabled: postInCommunity,
    initialData: useCommunityInitialData ? initialCommunity : undefined,
    initialDataUpdatedAt: useCommunityInitialData ? Date.now() : undefined,
    staleTime: StaleTime.LONG
  });
  const communityData = communityQuery.data;
  useQueryErrorEffect(communityQuery, (error) => {
    handleError(error, { method: 'getCommunity', params: { category, observer: communityObserver } });
  });

  // SSR seeded only the first comments page, for ssrObserver - seed the cache only when the
  // client observer matches, otherwise refetch to get observer-specific stats
  const useDiscussionInitialData = !!initialDiscussion && observer === ssrEffectiveObserver;
  // Sort order the seeded page was built with; the seed holds the right entries only for it
  const [seededCommentSort] = useState(initialDiscussion?.sort);
  const [hasFullDiscussion, setHasFullDiscussion] = useState(false);
  const discussionQuery = useQuery({
    queryKey: ['discussionData', author, permlink, observer, postsNamespace],
    queryFn: async () => {
      const discussion = await getDiscussion(author, permlink, observer);
      // Set only by fetches, never by the seed or optimistic setQueryData updates
      setHasFullDiscussion(true);
      return discussion;
    },
    initialData: useDiscussionInitialData ? initialDiscussion.entries : undefined,
    initialDataUpdatedAt: useDiscussionInitialData ? Date.now() : undefined,
    staleTime: StaleTime.MEDIUM
  });
  const {
    data: discussionData,
    refetch: refetchDiscussion,
    isFetching: discussionIsFetching
  } = discussionQuery;
  useQueryErrorEffect(discussionQuery, (error) => {
    handleError(error, { method: 'getDiscussion', params: { author, permlink, observer } });
    setCommentsPage(1);
  });
  const isPartialDiscussion = useDiscussionInitialData && !hasFullDiscussion;
  const commentSortOrder = parseCommentSort(commentSort);
  const awaitingFullDiscussion =
    isPartialDiscussion && (commentsPage > 1 || commentSortOrder !== seededCommentSort);

  useEffect(() => {
    if (awaitingFullDiscussion) refetchDiscussion();
  }, [awaitingFullDiscussion, refetchDiscussion]);

  const upvotes = useDiscussionUpvotes({
    author,
    permlink,
    observer,
    postsNamespace,
    discussion: discussionData,
    sort: commentSortOrder,
    seeded: isPartialDiscussion ? initialDiscussion?.upvotes : undefined,
    seededSort: seededCommentSort
  });
  const discussionState = useMemo(
    () => (discussionData ? sortDiscussion(discussionData, commentSortOrder, upvotes) : undefined),
    [discussionData, commentSortOrder, upvotes]
  );

  const paginatedDiscussionState = useMemo(() => {
    if (!discussionState || !postData) return undefined;
    if (!isPartialDiscussion || !initialDiscussion) {
      return paginateDiscussion(discussionState, postData, commentsPage);
    }
    // The seed is the first page; page count and top-level total come from the whole discussion
    const firstPage = paginateDiscussion(discussionState, postData, 1);
    return {
      ...firstPage,
      totalPages: Math.max(firstPage.totalPages, initialDiscussion.totalPages),
      totalMainComments: initialDiscussion.totalMainComments
    };
  }, [discussionState, postData, commentsPage, isPartialDiscussion, initialDiscussion]);
  const firstPost = discussionState?.find((post) => post.depth === 0);
  const post_is_pinned = firstPost?.stats?.is_pinned ?? false;

  const thisPost = discussionState?.find((post) => post.permlink === permlink && postData?.author === author);
  // Use thisPost.depth if available, fallback to postData.depth (for optimistic posts), default to 0
  const postDepth = thisPost?.depth ?? postData?.depth ?? 0;
  const commentSite = postDepth !== 0;
  const userFromDMCA = dmcaUserList.some((e) => e === postData?.author);

  const rolesQuery = useQuery({
    queryKey: ['rolesList', category],
    queryFn: () => getListCommunityRoles(category),
    enabled: postInCommunity,
    initialData: initialCommunityRoles ?? undefined,
    initialDataUpdatedAt: initialCommunityRoles ? Date.now() : undefined,
    staleTime: StaleTime.LONG,
    select: (data) => {
      const userRole = data?.find((e) => e[0] === user.username);
      const userCanModerate = userRole
        ? userRole[1] === 'mod' || userRole[1] === 'admin' || userRole[1] === 'owner'
        : false;
      return userCanModerate;
    }
  });
  const userCanModerate = rolesQuery.data;
  useQueryErrorEffect(rolesQuery, (error) => {
    handleError(error, { method: 'getListCommunityRoles', params: { category } });
  });

  const { data: mutedList } = useFollowListQuery(user.username, 'muted', initialMutedList);
  const effectiveMutedList = mutedList || initialMutedList || EMPTY_MUTED_LIST;

  // Replies hidden by the blacklist filter on the current comments page (muted or low-reputation authors)
  const hiddenCommentsCount = useMemo(() => {
    if (!postData || !paginatedDiscussionState) return 0;
    return paginatedDiscussionState.comments.filter((comment) => {
      // Skip the post itself (only count its replies)
      if (comment.author === postData.author && comment.permlink === postData.permlink) return false;
      const isMutedByViewer = effectiveMutedList.some((x) => x.name === comment.author);
      return comment.stats?.gray || isMutedByViewer;
    }).length;
  }, [paginatedDiscussionState, postData, effectiveMutedList]);

  const pinMutations = usePinMutation();
  const unpinMutation = useUnpinMutation();

  const pin = async () => {
    try {
      await pinMutations.mutateAsync({ community: category, username: author, permlink });
    } catch (error) {
      handleError(error, { method: 'pin', params: { community: category, username: author, permlink } });
    }
  };
  const unpin = async () => {
    try {
      await unpinMutation.mutateAsync({ community: category, username: author, permlink });
    } catch (error) {
      handleError(error, { method: 'unpin', params: { community: category, username: author, permlink } });
    }
  };

  const deletePostMutation = useDeletePostMutation();
  const basepath = getBasePath();
  const deleteComment = async (permlink: string) => {
    try {
      await deletePostMutation.mutateAsync({ permlink });
      setIsSubmitting(true);
      // Wait 2 seconds before redirecting
      await new Promise((resolve) => setTimeout(resolve, 2000));

      // Use window.location for subdirectory deployments to ensure catch-all route works
      if (basepath) {
        // Security: Build path safely to prevent XSS
        const safePath = buildSafePath(basepath, `/@${author}/posts`);
        if (safePath) {
          window.location.href = safePath;
        } else {
          // Fallback to client navigation if path construction fails
          router.push(`/@${author}/posts`);
        }
      } else {
        // Use client-side navigation for root deployments (faster)
        router.push(`/@${author}/posts`);
      }
    } catch (error) {
      setIsSubmitting(false);
      handleError(error, { method: 'deleteComment', params: { permlink } });
    }
  };

  useEffect(() => {
    setMutedPost(hiddenByDefault);
  }, [hiddenByDefault]);

  // Reset comments pagination when the post changes
  useEffect(() => {
    setCommentsPage(1);
    setHasFullDiscussion(false);
  }, [author, permlink]);

  // Stable callback for CommentsSection
  const handleSetCommentsPage = useCallback((page: number | ((prev: number) => number)) => {
    setCommentsPage(page);
  }, []);

  // Stable callback for PostBodySection
  const handleShowMutedContent = useCallback(() => {
    setMutedPost(false);
  }, []);

  const isPending = searchParams?.get('pending') === '1';
  const responsesCount = postData?.children ?? 0;
  const footerResponsesText =
    responsesCount === 0
      ? t('post_content.footer.no_responses')
      : responsesCount === 1
        ? t('post_content.footer.response')
        : t('post_content.footer.responses', { responses: responsesCount });
  if (userFromGDPR) return <NoDataError />;
  if (!postData && !postIsLoading) {
    if (isPending) return <PendingIndexingMessage author={author} permlink={permlink} observer={observer} />;
    return <NoDataError />;
  }

  return (
    <>
      {/* The post keeps 8/12 of the width; the suggestions sidebar takes at least 15rem (narrower, its heading
          wraps word by word) out of the right spacer, which centres the post once both sides get their 1/6 */}
      <div className="grid grid-cols-1 md:grid-cols-[minmax(15rem,1fr)_calc(100%*2/3)_minmax(0,1fr)]">
        <div className="hidden md:block">
          {suggestionData ? <AnimatedList suggestions={suggestionData} title={suggestionsTitle} /> : null}
        </div>
        <div className="w-full min-w-0 py-8 md:mx-auto md:flex md:flex-col">
          <div className={postContainerClasses}>
            {crossedPost ? (
              <div className="mb-4 flex items-center gap-2 bg-background-secondary p-5 text-sm">
                <Icons.crossPost className="h-4 w-4" />
                <span>
                  <Trans
                    i18nKey="post_content.cross_posted_banner"
                    values={{ author: postData?.author, community: postData?.community_title ?? postData?.community }}
                    components={{
                      author: (
                        // Trans fills in the children from the translation.
                        <BasePathLink href={`/@${postData?.author}`} className="font-bold hover:text-destructive">
                          {postData?.author}
                        </BasePathLink>
                      ),
                      post: (
                        <Link
                          href={`/@${postData?.json_metadata?.original_author}/${postData?.json_metadata?.original_permlink}`}
                          className="font-bold hover:text-destructive"
                        />
                      ),
                      community: (
                        <Link href={`/created/${postData?.community}`} className="font-bold hover:text-destructive" />
                      )
                    }}
                  />
                </span>
              </div>
            ) : null}
            {postData ? (
              <div>
                {/* Post Header Section */}
                <div className="mb-5 border-b border-border pb-5">
                  {!commentSite ? (
                    <div className="flex items-start justify-between gap-3">
                      <h1
                        className="font-sanspro text-2xl font-extrabold leading-tight tracking-tight text-foreground sm:text-3xl sm:leading-9"
                        data-testid="article-title"
                        dir="auto"
                      >
                        {postData.title}
                        {postData.percent_hbd === 0 && (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  className="ms-2 inline-flex items-center align-middle"
                                  data-testid="powered-up-100-trigger"
                                >
                                  <Icons.hive className="h-5 w-5 text-red-500" />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent data-testid="powered-up-100-tooltip">
                                {t('cards.post_card.powered_up_100')}
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        )}
                      </h1>
                      {postInCommunity && (
                        <div className="mt-1 shrink-0 cursor-pointer rounded-full border border-transparent p-1.5 text-muted-foreground transition-colors hover:border-border hover:bg-background-secondary hover:text-destructive">
                          {!user.isLoggedIn ? (
                            <DialogLogin>
                              <FlagIcon onClick={() => {}} />
                            </DialogLogin>
                          ) : communityData ? (
                            <AlertDialogFlag
                              community={category}
                              username={author}
                              permlink={permlink}
                              flagText={communityData.flag_text}
                            >
                              <FlagIcon onClick={() => {}} />
                            </AlertDialogFlag>
                          ) : null}
                        </div>
                      )}
                    </div>
                  ) : (
                    <ContextLinks
                      data={postData}
                      noContext={!!discussionState && !discussionState.some((e) => e.depth === 1)}
                    />
                  )}
                  {postData._optimistic && <OptimisticStatusBanner createdAt={postData.created} />}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <UserInfo
                      permlink={permlink}
                      moderateEnabled={!!userCanModerate}
                      author={crossPostData?.author ?? postData.author}
                      author_reputation={crossPostData?.author_reputation ?? postData.author_reputation}
                      author_title={postData.author_title}
                      authored={postData.json_metadata?.author}
                      community_title={crossPostData?.community_title ?? communityData?.title ?? ''}
                      community={crossPostData?.community ?? category}
                      category={postData.category}
                      created={postData.created}
                      blacklist={
                        firstPost
                          ? firstPost.blacklists
                          : thisPost
                            ? thisPost.blacklists
                            : postData.blacklists
                      }
                    />
                    {/* Reblog Button in Header */}
                    {!commentSite && (
                      <ReblogTrigger
                        author={postData.author}
                        permlink={postData.permlink}
                        url={postData.url}
                        dataTestidTooltipContent="post-header-reblog-tooltip"
                        dataTestidTooltipIcon="post-header-reblog-icon"
                        isReblogged={isReblogged}
                        showLabel
                      />
                    )}
                  </div>
                </div>
                {postIsLoading || awaitingBody ? (
                  <Loading loading />
                ) : liteEdit && !bodyWithheld && !user.isLoggedIn ? (
                  <LiteEditForm
                    entry={postData}
                    onClose={() => setLiteEdit(false)}
                    discussionAuthor={author}
                    discussionPermlink={permlink}
                    observer={observer}
                  />
                ) : liteTombstone ? (
                  <LiteTombstoneNotice />
                ) : edit && !bodyWithheld && commentSite && postData.parent_author && postData.parent_permlink ? (
                  <ReplyTextbox
                    editMode={edit}
                    onSetReply={setEdit}
                    username={postData.parent_author}
                    permlink={postData.permlink}
                    parentPermlink={postData.parent_permlink}
                    storageId={editStorageId}
                    comment={postData}
                    discussionAuthor={author}
                    discussionPermlink={permlink}
                    observer={observer}
                  />
                ) : edit && !bodyWithheld ? (
                  <PostForm
                    username={postData.author}
                    editMode={edit}
                    setEditMode={setEdit}
                    sideBySidePreview={false}
                    post_s={postData}
                    refreshPage={() => {
                      router.replace(pathname || '/');
                    }}
                    setIsSubmitting={setIsSubmitting}
                  />
                ) : legalBlockedUser ? (
                  <div className="px-2 py-6">{t('global.unavailable_for_legal_reasons')}</div>
                ) : copyRightCheck || userFromDMCA ? (
                  <div className="px-2 py-6">{t('post_content.body.copyright')}</div>
                ) : (
                  <PostBodySection
                    body={postData.body}
                    author={bodyAuthor}
                    permlink={postData.permlink}
                    mainPost={postData.depth === 0}
                    crossPostBody={crossPostData?.body}
                    mutedPost={mutedPost}
                    mutedReasons={bodyMutedReasons}
                    compromised={compromisedBodyAuthor}
                    onShowMutedContent={handleShowMutedContent}
                  />
                )}
                {/* Tags Section */}
                <div className="clear-both mt-6 border-t border-border pt-5">
                  {!commentSite ? (
                    <ul className="flex flex-wrap gap-2" data-testid="hashtags-post">
                      {Array.isArray(postData.json_metadata?.tags) &&
                        postData.json_metadata.tags
                          .filter((e) => e !== postData.category && e !== '' && e !== postData.community)
                          .map((tag: string) => (
                            <li key={tag}>
                              <Link
                                href={`/trending/${tag}`}
                                dir="auto"
                                className="inline-block rounded-full border border-border bg-background-secondary px-3 py-1 text-sm font-medium text-muted-foreground transition-all hover:border-destructive hover:bg-destructive/10 hover:text-destructive"
                              >
                                #{tag}
                              </Link>
                            </li>
                          ))}
                    </ul>
                  ) : null}
                </div>
                {/* Post Footer */}
                <div
                  className="mt-5 rounded-lg border border-border bg-background-secondary/20 px-4 py-3 text-sm text-primary"
                  data-testid="author-data-post-footer"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    {/* Meta info */}
                    <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                      <Clock className="mr-1 h-4 w-4" />
                      <span title={formatDateTime(postData.created, locale, 'weekdayDateYear', 'UTC')} data-testid="post-footer-timestamp">
                        <TimeAgo date={postData.created} />
                      </span>
                      <span className="mx-1">·</span>
                      <span>{t('post_content.footer.in')}</span>
                      <span className="font-semibold text-destructive">
                        {postData.community_title ? (
                          <Link
                            href={`/trending/${crossPostData?.community ?? postData.community}`}
                            className="hover:underline"
                            data-testid="footer-comment-community-category-link"
                            dir="auto"
                          >
                            {crossPostData?.community_title ?? postData.community_title}
                          </Link>
                        ) : (
                          <Link
                            href={`/trending/${postData.category}`}
                            className="hover:underline"
                            data-testid="footer-comment-community-category-link"
                            dir="auto"
                          >
                            #{postData.category}
                          </Link>
                        )}
                      </span>
                      <span className="mx-1">·</span>
                      <span>{t('post_content.footer.by')}</span>
                      <div className="flex items-center">
                        <UserPopoverCard
                          author={postData.json_metadata?.original_author ?? postData.author}
                          author_reputation={crossPostData?.author_reputation ?? postData.author_reputation}
                          blacklist={
                            firstPost
                              ? firstPost.blacklists
                              : thisPost
                                ? thisPost.blacklists
                                : postData.blacklists
                          }
                        />
                        {postData.author_title ? (
                          <Badge variant="outline" className="ml-1 border-destructive text-slate-500">
                            <span className="mr-1">{postData.author_title}</span>
                            <ChangeTitleDialog
                              community={category}
                              moderateEnabled={!!userCanModerate}
                              userOnList={postData.author}
                              title={postData.author_title ?? ''}
                              permlink={permlink}
                            />
                          </Badge>
                        ) : (
                          <ChangeTitleDialog
                            community={category}
                            moderateEnabled={!!userCanModerate}
                            userOnList={postData.author}
                            title={postData.author_title ?? ''}
                            permlink={permlink}
                          />
                        )}
                      </div>
                    </div>
                    {/* Stats */}
                    <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-sm">
                      <VotesComponentWrapper post={postData} type="post" />
                      <span className="h-4 w-px bg-border" />
                      <DetailsCardHover
                        post={postData}
                        decline={parseFloat(postData.max_accepted_payout) === 0}
                        post_page
                      >
                        <span
                          data-testid="comment-payout"
                          className={`font-bold text-destructive hover:cursor-pointer ${
                            parseFloat(postData.max_accepted_payout) === 0
                              ? 'text-gray-600! line-through'
                              : ''
                          }`}
                        >
                          <bdi dir="ltr">{formatDollars(postData.payout ?? 0, locale)}</bdi>
                        </span>
                      </DetailsCardHover>
                      {postVoteCount ? (
                        <>
                          <span className="h-4 w-px bg-border" />
                          <DetailsCardVoters
                            post={postData}
                            className="font-medium text-destructive"
                            label={t('post_content.footer.votes_count', { count: postVoteCount })}
                          />
                        </>
                      ) : null}
                    </div>
                  </div>
                  {/* Actions Row */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2" data-testid="comment-respons-header">
                      <ReblogTrigger
                        author={postData.author}
                        permlink={postData.permlink}
                        url={postData.url}
                        dataTestidTooltipContent="post-footer-reblog-tooltip"
                        dataTestidTooltipIcon="post-footer-reblog-icon"
                        isReblogged={isReblogged}
                      />
                      <span className="text-border">|</span>
                      {user && user.isLoggedIn ? (
                        <>
                          <button
                            onClick={() => {
                              setReply(!reply);
                            }}
                            className="flex items-center font-medium text-destructive transition-colors hover:text-destructive/80"
                            data-testid="comment-reply"
                          >
                            {t('post_content.footer.reply')}
                          </button>
                          {pinMutations.isPending || unpinMutation.isPending ? (
                            <div className="ml-2">
                              <CircleSpinner
                                loading={pinMutations.isPending || unpinMutation.isPending}
                                size={18}
                                color="#dc2626"
                              />
                            </div>
                          ) : userCanModerate && postData.depth === 0 ? (
                            <div className="flex flex-col items-center">
                              {/* <button
                            disabled={postData.stats?._temporary}
                            className={clsx('ml-2 flex items-center text-destructive', {
                              'animate-pulse cursor-not-allowed text-destructive':
                                firstPost?.stats?._temporary
                            })}
                            onClick={post_is_pinned ? unpin : pin}
                          >
                            {post_is_pinned ? t('communities.unpin') : t('communities.pin')}
                          </button> */}
                              {/* TODO swap two button to one when api return stats.is_pinned,
                                temprary use two button to unpin and pin
                                */}
                              <button
                                className="ml-2 flex items-center text-destructive"
                                onClick={pin}
                                data-testid="post-pin-button"
                              >
                                {t('communities.pin')}
                              </button>
                              <button
                                className="ml-2 flex items-center text-destructive"
                                onClick={unpin}
                                data-testid="post-unpin-button"
                              >
                                {t('communities.unpin')}
                              </button>
                            </div>
                          ) : null}
                          {userCanModerate ? (
                            <MutePostDialog
                              comment={false}
                              community={category}
                              username={postData.author}
                              permlink={postData.permlink}
                              contentMuted={postData.stats?.gray ?? false}
                              discussionPermlink={postData.permlink}
                              discussionAuthor={postData.author}
                              temporaryDisable={postData.stats?._temporary}
                            />
                          ) : null}
                        </>
                      ) : (
                        <>
                          <LiteReplyTrigger
                            open={reply}
                            onToggle={() => setReply(!reply)}
                            className="flex items-center text-destructive"
                            testId="comment-reply"
                          >
                            {t('post_content.footer.reply')}
                          </LiteReplyTrigger>
                          <LiteOwnerActions
                            entry={postData}
                            editing={liteEdit}
                            onToggleEdit={() => setLiteEdit((prev) => !prev)}
                            onDeleted={(mode) => {
                              if (mode === 'l1_delete') router.push(liteDeletedPostDestination(postData));
                            }}
                            separator={<span className="mx-1">|</span>}
                            className="flex items-center text-destructive"
                            discussionAuthor={author}
                            discussionPermlink={permlink}
                            observer={observer}
                          />
                        </>
                      )}
                      {postData.children === 0 &&
                      user.isLoggedIn &&
                      postData.author === user.username &&
                      new Date() < new Date(`${postData.payout_at}Z`) ? (
                        <>
                          <span className="mx-1">|</span>
                          <PostDeleteDialog
                            permlink={postData.permlink}
                            action={(permlink) => {
                              deleteComment(permlink);
                            }}
                            kind="post"
                          >
                            <button
                              disabled={edit || deletePostMutation.isPending}
                              className="flex items-center text-destructive"
                              data-testid="comment-card-footer-delete"
                            >
                              {deletePostMutation.isPending ? (
                                <CircleSpinner
                                  loading={deletePostMutation.isPending}
                                  size={18}
                                  color="#dc2626"
                                />
                              ) : (
                                t('cards.comment_card.delete')
                              )}
                            </button>
                          </PostDeleteDialog>
                        </>
                      ) : null}
                      {user && user.isLoggedIn && postData.author === user.username && !edit ? (
                        <>
                          <span className="mx-1">|</span>
                          <button
                            onClick={() => {
                              setEdit(!edit);
                            }}
                            className="flex items-center text-destructive"
                            data-testid="post-edit"
                          >
                            {t('post_content.footer.edit')}
                          </button>
                        </>
                      ) : null}
                      <span className="text-border">|</span>
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Link
                              href={`/${postData.category}/@${postData.author}/${postData.permlink}#comments`}
                              aria-label={joinSentences([footerResponsesText, t('cards.post_card.open_comments')], locale)}
                              className="flex cursor-pointer items-center text-muted-foreground transition-colors hover:text-foreground"
                              data-testid="comment-respons"
                            >
                              {postData.children > 1 ? (
                                <Icons.messagesSquare className="mr-1 h-4 w-4" aria-hidden="true" />
                              ) : (
                                <Icons.comment className="mr-1 h-4 w-4" aria-hidden="true" />
                              )}
                              <span className="font-medium">{postData.children}</span>
                            </Link>
                          </TooltipTrigger>
                          <TooltipContent data-testid="post-footer-response-tooltip">
                            <p>{footerResponsesText}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                      <span className="text-border">|</span>
                      <TooltipProvider>
                        <Tooltip
                          open={filterTooltipOpen}
                          onOpenChange={setFilterTooltipOpen}
                          disableHoverableContent={false}
                        >
                          <TooltipTrigger asChild>
                            {/* translate="no" prevents React reconciliation crash when browser auto-translate replaces dynamic text nodes (badge count, off label) */}
                            <div
                              translate="no"
                              className="flex items-center gap-1.5"
                              // preventDefault skips Radix's blur-close when focus moves into the tooltip content
                              onBlur={(focusEvent) => {
                                if (
                                  focusEvent.relatedTarget instanceof Node &&
                                  filterTooltipContentRef.current?.contains(focusEvent.relatedTarget)
                                ) {
                                  focusEvent.preventDefault();
                                }
                              }}
                            >
                              <CheckboxPrimitive.Root
                                id="comment-filter"
                                checked={filteringEnabled}
                                onCheckedChange={(checked) => setFilteringEnabled(checked === true)}
                                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[state=checked]:text-primary data-[state=checked]:hover:text-primary"
                              >
                                {filteringEnabled ? (
                                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                                ) : (
                                  <ShieldOff className="h-5 w-5" aria-hidden="true" />
                                )}
                              </CheckboxPrimitive.Root>
                              <Label
                                htmlFor="comment-filter"
                                className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
                              >
                                {t('select_sort.sort_comments.filter_short_label')}
                                {filteringEnabled && hiddenCommentsCount > 0 && (
                                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums">
                                    {t('select_sort.sort_comments.filtered_count', {
                                      count: hiddenCommentsCount
                                    })}
                                  </span>
                                )}
                                {!filteringEnabled && (
                                  <span className="text-[11px] italic">
                                    {t('select_sort.sort_comments.filter_off')}
                                  </span>
                                )}
                              </Label>
                            </div>
                          </TooltipTrigger>
                          <TooltipContent ref={filterTooltipContentRef} side="bottom" className="max-w-xs">
                            <p>
                              {t('select_sort.sort_comments.filter_tooltip')}{' '}
                              <button
                                type="button"
                                // block focus steal on mousedown so the trigger's blur-close can't unmount the button mid-click
                                onPointerDown={(e) => e.preventDefault()}
                                onClick={() => setFilteringEnabled((prev) => !prev)}
                                className="font-medium text-destructive underline underline-offset-2 hover:no-underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {filteringEnabled
                                  ? t('select_sort.sort_comments.filter_tooltip_click_show')
                                  : t('select_sort.sort_comments.filter_tooltip_click_hide')}
                              </button>
                            </p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </div>
                    {/* Share buttons */}
                    <div className="flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1">
                      <FacebookShare url={sitePath(postData.url)} />
                      <TwitterShare title={postData.title} url={sitePath(postData.url)} />
                      <LinkedInShare title={postData.title} url={sitePath(postData.url)} />
                      <RedditShare title={postData.title} url={sitePath(postData.url)} />
                      <SharePost path={sitePath(postData.url)} title={postData.title}>
                        <Link2 className="h-[18px] w-[18px]" aria-hidden />
                      </SharePost>
                    </div>
                  </div>
                </div>
                {reply && postData && !user.isLoggedIn ? (
                  <div className="mt-4 px-4">
                    <LiteReplyBox
                      parentAuthor={postData.author}
                      l1ParentAuthor={liteL1Author(postData)}
                      parentPermlink={permlink}
                      discussionAuthor={author}
                      discussionPermlink={permlink}
                      observer={observer}
                      onSetReply={setReply}
                    />
                  </div>
                ) : null}
                {reply && postData && user.isLoggedIn ? (
                  <div className="mt-4 px-4">
                    <ReplyTextbox
                      editMode={false}
                      onSetReply={setReply}
                      username={postData.author}
                      permlink={permlink}
                      storageId={replyStorageId}
                      comment={storedComment}
                      discussionAuthor={author}
                      discussionPermlink={permlink}
                      observer={observer}
                    />
                  </div>
                ) : null}
                {crossedPost ? (
                  <div className="mb-12 flex w-full justify-center">
                    <Link
                      href={`/@${postData.json_metadata?.original_author}/${postData.json_metadata?.original_permlink}`}
                    >
                      <Button variant="redHover">{t('post_content.browse_to_original_post', {
                          author: postData.json_metadata?.original_author
                        })}</Button>
                    </Link>
                  </div>
                ) : null}
                <div className="md:hidden">
                  {!!suggestionData ? (
                    <div className="mt-6 border-t border-border pt-4">
                      <h2 className="mb-3 px-4 font-sanspro text-lg font-bold">{suggestionsTitle}</h2>
                      <SuggestionsList suggestions={suggestionData} horizontal />
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <Loading loading={postIsLoading} />
            )}
          </div>
          <div id="comments" className="flex" />
          {awaitingFullDiscussion && discussionIsFetching ? (
            <Loading loading />
          ) : !!postData && paginatedDiscussionState ? (
            <CommentsSection
              postData={postData}
              paginatedDiscussionState={paginatedDiscussionState}
              userCanModerate={!!userCanModerate}
              mutedList={effectiveMutedList}
              flagText={communityData?.flag_text}
              discussionAuthor={author}
              discussionPermlink={permlink}
              observer={observer}
              commentsPage={commentsPage}
              setCommentsPage={handleSetCommentsPage}
              filteringEnabled={filteringEnabled}
            />
          ) : null}
        </div>
        <div />
      </div>
      <PostingLoader isSubmitting={isSubmitting} />
    </>
  );
};
export default PostContent;
