import { useTranslation } from '@/blog/i18n/client';
import type { PostRestriction } from '@/blog/features/community-profile/lib/post-permission';

/** Says, in place of the New post link, why the viewer may not post in the community. */
const PostRestrictionNote = ({ restriction }: { restriction: PostRestriction }) => {
  const { t } = useTranslation('common_blog');
  return (
    <p className="text-sm text-muted-foreground" data-testid="community-post-restriction-note">
      {restriction === 'muted' ? t('communities.muted_cannot_post') : t('communities.only_members_can_post')}
    </p>
  );
};

export default PostRestrictionNote;
