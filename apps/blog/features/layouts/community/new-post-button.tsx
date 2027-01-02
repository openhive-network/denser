import { useStorageWithTTL } from '@ui/hooks/useStorageWithTTL';
import { StorageTTL } from '@ui/lib/storage-with-ttl';
import { buttonVariants } from '@ui/components/button';
import { cn } from '@ui/lib/utils';
import { Link } from '@hive/ui';
import { DEFAULT_PREFERENCES, Preferences } from '@/blog/lib/utils';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { useTranslation } from '../../../i18n/client';

type AccountFormValues = {
  title: string;
  postArea: string;
  postSummary: string;
  tags: string;
  author: string;
  category: string;
};
const NewPost = ({ name }: { name: string }) => {
  const { user } = useUserClient();
  const { t } = useTranslation('common_blog');
  // User preferences are permanent (no TTL) - use empty key when not logged in
  const [preferences] = useStorageWithTTL<Preferences>(
    user.username ? `user-preferences-${user.username}` : '',
    DEFAULT_PREFERENCES,
    StorageTTL.PERMANENT
  );

  const defaultValues = {
    title: '',
    postArea: '',
    postSummary: '',
    tags: '',
    author: '',
    category: 'blog',
    beneficiaries: [],
    maxAcceptedPayout: preferences.blog_rewards === '0%' ? 0 : 1000000,
    payoutType: preferences.blog_rewards
  };
  // Post drafts expire after 30 days - use empty key when not logged in
  const [storedPost, storePost] = useStorageWithTTL<AccountFormValues>(
    user.username ? `postData-new-${user.username}` : '',
    defaultValues,
    StorageTTL.DRAFT
  );
  return (
    <Link
      className={cn(
        buttonVariants({ size: 'sm' }),
        'w-full bg-blue-600 px-2 text-center text-slate-50 hover:bg-blue-700'
      )}
      href={`/submit.html?category=${name}`}
      onClick={() => storePost({ ...storedPost, category: name })}
      data-testid="community-new-post-button"
    >
      {t('communities.buttons.new_post')}
    </Link>
  );
};
export default NewPost;
