'use client';

import { Label } from '@ui/components/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ui/components/select';
import { useTranslation } from '@/blog/i18n/client';
import { HOME_PAGES, resolveHomePage, type HomePage } from '@/blog/lib/home-page';
import { isForYouEnabled } from '@/blog/lib/utils';

interface HomePageSelectProps {
  /** The stored choice, if any */
  value: HomePage | undefined;
  onChange: (homePage: HomePage) => void;
}

/** The preference for the feed `/` shows; For You is offered where the site has it. */
const HomePageSelect = ({ value, onChange }: HomePageSelectProps) => {
  const { t } = useTranslation('common_blog');
  const labels: Record<HomePage, string> = {
    'my-friends': t('navigation.communities_nav.my_friends'),
    trending: t('select_sort.posts_sort.trending'),
    'for-you': t('select_sort.posts_sort.for_you')
  };
  const offered = HOME_PAGES.filter((homePage) => homePage !== 'for-you' || isForYouEnabled);

  return (
    <div data-testid="home-page">
      <Label htmlFor="home-page">{t('settings_page.home_page')}</Label>
      <Select value={resolveHomePage(value, isForYouEnabled)} onValueChange={onChange} name="home-page">
        <SelectTrigger id="home-page">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {offered.map((homePage) => (
              <SelectItem key={homePage} value={homePage}>
                {labels[homePage]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
};

export default HomePageSelect;
