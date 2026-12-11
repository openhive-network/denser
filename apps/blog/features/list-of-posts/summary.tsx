'use client';

import PostCardHidden from '@/blog/features/list-of-posts/post-card-hidden';
import { Preferences } from '@/blog/lib/utils';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { Badge } from '@ui/components/badge';
import { CardContent, CardDescription, CardTitle } from '@ui/components/card';
import { Separator } from '@ui/components/separator';
import { useTranslation } from '@/blog/i18n/client';
import { Link } from '@hive/ui';
import type { CardEntry } from './lib/card-entry';

const PostSummary = ({
  post,
  nsfw,
  setNSFW,
  userFromDMCA,
  legalBlockedUser
}: {
  post: CardEntry;
  nsfw: Preferences['nsfw'];
  setNSFW: (nsfw: Preferences['nsfw']) => void;
  userFromDMCA: boolean;
  legalBlockedUser: boolean;
}) => {
  const { t } = useTranslation('common_blog');
  const revealPost = () => setNSFW(nsfw === 'warn' ? 'show' : 'warn');
  const { user } = useUserClient();
  return (
    <CardContent>
      {nsfw === 'show' ? (
        <>
          <CardTitle data-testid="post-title" className="text-md" dir="auto">
            {/* The badge's own dir keeps it out of the title's dir="auto" detection */}
            {Array.isArray(post.json_metadata?.tags) && post.json_metadata.tags.includes('nsfw') ? (
              <Badge variant="outline" className="mx-1 border-destructive text-destructive" dir="ltr">
                nsfw
              </Badge>
            ) : null}
            <Link
              href={`/${post.category}/@${post.author}/${post.permlink}`}
              className="whitespace-normal wrap-break-word visited:text-gray-500 dark:visited:text-gray-400"
            >
              {post.title}
            </Link>
          </CardTitle>
          <CardDescription
            dir="auto"
            className="block w-auto wrap-break-word max-md:line-clamp-3 md:overflow-hidden md:text-ellipsis md:whitespace-nowrap"
          >
            <Link href={`/${post.category}/@${post.author}/${post.permlink}`} data-testid="post-description">
              {userFromDMCA
                ? t('cards.content_removed')
                : legalBlockedUser
                  ? t('global.unavailable_for_legal_reasons')
                  : post.summary}
            </Link>
          </CardDescription>
          <Separator orientation="horizontal" className="my-1" />
        </>
      ) : (
        <PostCardHidden user={user} revealPost={revealPost} />
      )}
    </CardContent>
  );
};

export default PostSummary;
