'use client';

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ui/components/select';
import { useRouter } from 'next/navigation';
import { useTranslation } from '../../i18n/client';
import { useFeedNavigation } from './sorts/feed-navigation-context';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { useShownPath } from '@/blog/components/hooks/use-shown-path';
import { FOR_YOU_PATH, TRENDING_PATH } from '@/blog/lib/home-page';
import { isForYouEnabled } from '@/blog/lib/utils';
import { useIsLeavingOnSignOut } from '@/blog/features/tags-pages/sign-out-leave';

const PostSelectFilter = ({ param }: { param?: string }) => {
  const { t } = useTranslation('common_blog');
  const router = useRouter();
  const feedNavigation = useFeedNavigation();
  const path = useShownPath();
  const { user } = useUserClient();
  const isLeavingOnSignOut = useIsLeavingOnSignOut();
  // haf_fyp ranks across all of Hive, so For You is a global feed only, and a personal one
  const showForYou = isForYouEnabled && user.isLoggedIn && !param;
  const segment = path?.split('/')[1];
  const pathSort = segment ? `/${segment}` : TRENDING_PATH;
  // A sign-out leaving the page already names where it goes
  const currentPath = isLeavingOnSignOut ? TRENDING_PATH : pathSort;
  // Signed out on /for-you the selector still names the page, without offering it as a choice
  const namesForYouOnly = !showForYou && currentPath === FOR_YOU_PATH;
  const onValueChange = (next: string) => {
    const href = param ? `${next}/${param}` : next;
    if (feedNavigation) {
      feedNavigation.navigate(href);
    } else {
      router.push(href);
    }
  };
  return (
    <Select value={currentPath} onValueChange={onValueChange}>
      {/* A narrow phone row leaves the trigger little room: a longer translation wraps instead of being cut off */}
      <SelectTrigger
        className="h-auto min-h-10 gap-2 bg-background text-start [&>span]:line-clamp-none [&>span]:[overflow-wrap:anywhere] [&>svg]:shrink-0"
        data-testid="posts-filter"
      >
        <SelectValue placeholder={t('select_sort.posts_sort.trending')} />
      </SelectTrigger>
      <SelectContent data-testid="posts-filter-list">
        <SelectGroup>
          <SelectItem value="/trending">{t('select_sort.posts_sort.trending')}</SelectItem>
          <SelectItem value="/hot">{t('select_sort.posts_sort.hot')}</SelectItem>
          <SelectItem value="/created">{t('select_sort.posts_sort.new')}</SelectItem>
          <SelectItem value="/payout">{t('select_sort.posts_sort.payouts')}</SelectItem>
          {showForYou || namesForYouOnly ? (
            <SelectItem
              value={FOR_YOU_PATH}
              disabled={namesForYouOnly}
              className={namesForYouOnly ? 'hidden' : undefined}
            >
              {t('select_sort.posts_sort.for_you')}
            </SelectItem>
          ) : null}
          <SelectItem value="/muted">{t('select_sort.posts_sort.muted')}</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
};

export default PostSelectFilter;
