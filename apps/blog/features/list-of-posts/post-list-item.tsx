'use client';

import { memo, useEffect, useState } from 'react';
import { Link } from '@hive/ui';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@ui/components/tooltip';
import { Card, CardFooter, CardHeader } from '@ui/components/card';
import { Icons } from '@ui/components/icons';
import { Separator } from '@ui/components/separator';
import { Badge } from '@ui/components/badge';
import dmcaUserList from '@ui/config/lists/dmca-user-list';
import userIllegalContent from '@ui/config/lists/user-illegal-content';
import gdprUserList from '@ui/config/lists/gdpr-user-list';
import TimeAgo from '@ui/components/time-ago';
import { getUserAvatarUrl } from '@ui/lib/avatar-utils';
import { UserAvatarImg } from '@ui/components/user-avatar-img';
import { accountReputation } from '@hive/ui';
import { IFollowList } from '@hive/common-hiveio-packages/wax';
import { cn } from '@ui/lib/utils';
import { handleError } from '@ui/lib/handle-error';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import DetailsCardHover from './details-card-hover';
import PostImage from './post-img';
import { isCardGray, isCardImageRestricted } from './lib/card-image';
import type { CardEntry } from './lib/card-entry';
import { ReblogDialog } from './reblog-dialog';
import { useReblogMutation } from './hooks/use-reblog-mutation';
import PostCardCommentTooltip from './post-card-comment-tooltip';
import PostCardUpvotesTooltip from './post-card-upvotes-tooltip';
import PostCardBlacklistMark from './post-card-blacklist-mark';
import PostSummary from './summary';
import { Preferences } from '@/blog/lib/utils';
import { communityRoleLabel } from '@/blog/features/community-profile/lib/utils';
import { Trans, useTranslation } from '@/blog/i18n/client';
import VotesComponentWrapper from '@/blog/features/votes/votes-component-wrapper';
import { castVoteCount } from '@/blog/features/votes/lib/removed-votes';
import AuthorProfileLink from '@/blog/features/lite-account/author-profile-link';
import LiteDidBadge from '@/blog/features/lite-account/lite-did-badge';
import { authorDisplayName, isLiteDid } from '@/blog/features/lite-account/lite-did';
import { useLocale } from '@ui/components/locale-context';
import { formatDollars } from '@ui/lib/locale-format';

interface PostListItemProps {
  post: CardEntry;
  isCommunityPage: boolean | undefined;
  blacklist: IFollowList[] | undefined;
  nsfwPreferences: Preferences['nsfw'];
  isImagePriority?: boolean;
}

function arePostListItemPropsEqual(prev: PostListItemProps, next: PostListItemProps): boolean {
  // Check primitive props first (fast)
  if (prev.isCommunityPage !== next.isCommunityPage) return false;
  if (prev.nsfwPreferences !== next.nsfwPreferences) return false;
  if (prev.blacklist !== next.blacklist) return false;
  if (prev.isImagePriority !== next.isImagePriority) return false;

  // Check post identity and changing fields
  const prevPost = prev.post;
  const nextPost = next.post;

  return (
    prevPost.author === nextPost.author &&
    prevPost.permlink === nextPost.permlink &&
    prevPost.pending_payout_value === nextPost.pending_payout_value &&
    prevPost.payout === nextPost.payout &&
    prevPost.children === nextPost.children &&
    prevPost.reblogs === nextPost.reblogs &&
    castVoteCount(prevPost) === castVoteCount(nextPost) &&
    prevPost.stats?.gray === nextPost.stats?.gray &&
    prevPost.stats?.is_pinned === nextPost.stats?.is_pinned &&
    prevPost.blacklists === nextPost.blacklists &&
    prevPost.author_reputation === nextPost.author_reputation
  );
}

const PostListItem = memo(
  function PostListItem({
    post,
    isCommunityPage,
    blacklist,
    nsfwPreferences,
    isImagePriority = false
  }: PostListItemProps) {
  const { t } = useTranslation('common_blog');
  const { locale } = useLocale();
  const { user } = useUserClient();
  const reblogMutation = useReblogMutation();
  const tagExists = Array.isArray(post.json_metadata?.tags) && post.json_metadata.tags.includes('nsfw');
  const [nsfw, setNSFW] = useState<Preferences['nsfw']>(tagExists ? 'warn' : 'show');
  const reblogCount = post.reblogs ?? 0;

  const handleReblog = async () => {
    try {
      await reblogMutation.mutateAsync({ author: post.author, permlink: post.permlink, username: user.username });
    } catch (error) {
      handleError(error, { method: 'reblog', params: { author: post.author, permlink: post.permlink, username: user.username } });
    }
  };

  const dialogAction = (dialogResponse: boolean): void => {
    if (dialogResponse) {
      handleReblog();
    }
  };

  useEffect(() => {
    if (tagExists) {
      setNSFW(nsfwPreferences);
    }
  }, [nsfwPreferences, tagExists]);

  const blacklistCheck = blacklist ? blacklist.some((e) => e.name === post.author) : false;
  const userFromDMCA = dmcaUserList.includes(post.author);
  const legalBlockedUser = userIllegalContent.includes(post.author);

  if (gdprUserList.includes(post.author)) return null;

  // For cross-posts, source identity fields (author name, avatar, reputation,
  // origin community) from the original post. Engagement fields (payout, vote
  // count, comment count, timestamp, clicked URL) remain from this cross-post
  // entry since they describe this specific on-chain object, not the original.
  // Matches the convention used by hive.blog and aligns with peakd / ecency
  // crediting the original content creator.
  const displayAuthor = post.original_entry?.author ?? post.author;
  const displayReputation = post.original_entry?.author_reputation ?? post.author_reputation;
  const displayCommunity = post.original_entry?.community ?? post.community;
  const displayCommunityTitle = post.original_entry?.community_title ?? post.community_title;
  const displayCategory = post.original_entry?.category ?? post.category;

  return (
    <li data-testid="post-list-item" className={isCardGray(post) ? 'opacity-50 hover:opacity-100' : ''}>
      {nsfw === 'hide' ? null : (
        <Card className="mb-4 bg-background px-2 text-primary">
          {post.original_entry ? (
            <div className="mt-2 rounded-sm bg-background-secondary px-2 py-1 text-sm" data-testid="cross-post-banner">
              <p className="flex items-center gap-1 text-xs md:text-sm">
                <Icons.crossPost className="h-4 w-4 text-slate-500 dark:text-slate-400" />{' '}
                <Trans
                  i18nKey="cards.cross_posted"
                  values={{
                    author: post.author,
                    original: `${post.original_entry.author}/${post.original_entry.permlink}`
                  }}
                  components={{
                    author: (
                      <Link
                        className="hover:cursor-pointer hover:text-destructive"
                        href={`/@${post.author}`}
                        data-testid="cross-post-author-link"
                      />
                    ),
                    original: (
                      <Link
                        href={`/${post.original_entry.community}/@${post.original_entry.author}/${post.original_entry.permlink}`}
                        className="text-destructive hover:cursor-pointer"
                        data-testid="cross-post-original-link"
                      />
                    )
                  }}
                />
              </p>
            </div>
          ) : null}
          {post.reblogged_by ? (
            <div className="flex items-center gap-2 py-1 text-sm">
              <Icons.forward className="h-4 w-4" />
              <span data-testid="reblogged-label">
                <Trans
                  i18nKey="cards.reblogged"
                  values={{ author: authorDisplayName(post.reblogged_by[0]) }}
                  components={{
                    author: (
                      <Link
                        href={`/@${post.reblogged_by[0]}`}
                        className="cursor-pointer hover:text-destructive"
                        data-testid="reblogged-author-link"
                      />
                    ),
                    badge: isLiteDid(post.reblogged_by[0]) ? <LiteDidBadge /> : <span />
                  }}
                />
              </span>
            </div>
          ) : null}
          <CardHeader className="px-0 py-1">
            <div className="md:text-md flex items-center text-sm">
              {nsfw === 'show' && post.blacklists.length < 1 && !blacklistCheck ? (
                <AuthorProfileLink author={displayAuthor} className="shrink-0" data-testid="post-card-avatar">
                  <UserAvatarImg
                    className="me-3 h-[24px] w-[24px] shrink-0 rounded-3xl object-cover"
                    src={getUserAvatarUrl(displayAuthor, 'small')}
                    alt=""
                    fetchPriority="low"
                  />
                </AuthorProfileLink>
              ) : null}
              <div className="flex flex-wrap items-center gap-0.5 md:flex-nowrap">
                <AuthorProfileLink
                  author={displayAuthor}
                  className="font-medium text-primary hover:cursor-pointer hover:text-destructive"
                  data-testid="post-author"
                >
                  {authorDisplayName(displayAuthor)}
                </AuthorProfileLink>{' '}
                {isLiteDid(displayAuthor) ? <LiteDidBadge /> : null}
                <span
                  title={t('post_content.reputation_title')}
                  className="me-1 block font-normal"
                  data-testid="post-author-reputation"
                >
                  ({accountReputation(displayReputation)})
                </span>
                <PostCardBlacklistMark blacklistCheck={blacklistCheck} blacklists={post.blacklists} />
                {post.author_role && post.author_role !== 'guest' && isCommunityPage ? (
                  <span className="text-xs uppercase md:text-sm">
                    &nbsp;{communityRoleLabel(post.author_role, t)}&nbsp;
                  </span>
                ) : null}
                {post.author_title ? (
                  <Badge variant="outline" className="me-1 border-destructive px-1 py-0 font-thin">
                    {post.author_title}
                  </Badge>
                ) : null}
                <span className="flex items-center text-xs md:text-sm">
                  {!isCommunityPage ? (
                    <>
                      &nbsp;{t('cards.post_card.in')}&nbsp;
                      {displayCommunity ? (
                        <Link
                          href={`/trending/${displayCommunity}`}
                          className="hover:cursor-pointer hover:text-destructive"
                          data-testid="post-card-community"
                          dir="auto"
                        >
                          {displayCommunityTitle}
                        </Link>
                      ) : (
                        <Link
                          href={`/trending/${displayCategory}`}
                          className="hover:cursor-pointer hover:text-destructive"
                          data-testid="post-card-category"
                          dir="auto"
                        >
                          #{displayCategory}
                        </Link>
                      )}
                      <span className="mx-1">•</span>
                    </>
                  ) : null}
                  <Link
                    href={`/${post.category}/@${post.author}/${post.permlink}`}
                    className="hover:cursor-pointer hover:text-destructive"
                    data-testid="post-card-timestamp"
                  >
                    <TimeAgo date={post.created} />
                  </Link>
                  {post.percent_hbd === 0 ? (
                    <span className="ms-1 flex items-center">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger data-testid="powered-up-100-trigger">
                            <Link href={`/${post.category}/@${post.author}/${post.permlink}`}>
                              <Icons.hive className="h-4 w-4" />
                            </Link>
                          </TooltipTrigger>
                          <TooltipContent data-testid="powered-up-100-tooltip">
                            {t('cards.post_card.powered_up_100')}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </span>
                  ) : null}
                  {post.stats && post.stats.is_pinned && isCommunityPage ? (
                    <Badge className="ms-1 bg-destructive text-white hover:bg-destructive">
                      <Link
                        href={`/${post.category}/@${post.author}/${post.permlink}`}
                        data-testid="post-pinned-tag"
                      >
                        {t('cards.badges.pinned')}
                      </Link>
                    </Badge>
                  ) : null}
                </span>
              </div>
            </div>
          </CardHeader>
          <div className="flex w-full flex-col md:flex-row ">
            <div>
              {nsfw === 'show' && !blacklistCheck && !isCardImageRestricted(post) ? (
                <>
                  <PostImage post={post} isPriority={isImagePriority} />
                </>
              ) : null}
            </div>
            <div className="w-full md:overflow-hidden">
              <PostSummary
                post={post}
                nsfw={nsfw}
                setNSFW={setNSFW}
                userFromDMCA={userFromDMCA}
                legalBlockedUser={legalBlockedUser}
              />
              <CardFooter className="pb-2">
                <div className="flex h-5 items-center space-x-2 text-sm" data-testid="post-card-footer">
                  <VotesComponentWrapper post={post} type="post" />

                  <DetailsCardHover post={post} decline={parseFloat(post.max_accepted_payout) === 0}>
                    <span
                      className={`flex items-center hover:cursor-pointer hover:text-destructive ${
                        parseFloat(post.max_accepted_payout) === 0 ? 'text-gray-600 line-through' : ''
                      }`}
                      data-testid="post-payout"
                    >
                      <bdi dir="ltr">{formatDollars(post.payout, locale)}</bdi>
                    </span>
                  </DetailsCardHover>

                  <Separator orientation="vertical" />
                  {post.stats ? <PostCardUpvotesTooltip post={post} votes={castVoteCount(post)} /> : null}
                  <Separator orientation="vertical" />
                  <PostCardCommentTooltip
                    comments={post.children}
                    url={`/${post.category}/@${post.author}/${post.permlink}/#comments`}
                  />
                  <Separator orientation="vertical" />
                  {!post.title.includes('RE: ') ? (
                    <div className="flex items-center" data-testid="post-card-reblog">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <div className="flex items-center">
                              <ReblogDialog author={post.author} permlink={post.permlink} action={dialogAction} url={post.url}>
                                <button
                                  disabled={reblogMutation.isPending}
                                  className={cn('flex cursor-pointer items-center hover:text-destructive', {
                                    'cursor-not-allowed opacity-50': reblogMutation.isPending
                                  })}
                                  data-testid="post-card-reblog-count"
                                >
                                  <Icons.forward className="h-4 w-4 sm:me-1" />
                                  {reblogCount}
                                </button>
                              </ReblogDialog>
                            </div>
                          </TooltipTrigger>
                          <TooltipContent data-testid="post-card-reblog-count-tooltip">
                            <p>{t('cards.post_card.reblog')}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </div>
                  ) : null}
                </div>
              </CardFooter>
            </div>
          </div>
        </Card>
      )}
    </li>
  );
  },
  arePostListItemPropsEqual
);

export default PostListItem;
