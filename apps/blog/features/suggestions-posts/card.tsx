import { Entry } from '@hive/common-hiveio-packages/wax';
import { find_first_img } from '../list-of-posts/lib/card-image';
import { proxifyCardImage } from '../list-of-posts/lib/card-image-src';
import { Link } from '@hive/ui';
import { useState } from 'react';
import { getDefaultImageUrl } from '@hive/ui';
import { useTranslation } from '@/blog/i18n/client';
import { formatCalendarDate, getTimeAgoDateTime } from '@ui/lib/locale-format';

const truncateTitle = (title: string, maxLength: number = 50) => {
  return title.length > maxLength ? `${title.substring(0, maxLength)}...` : title;
};

interface SuggestionsCardProps {
  entry: Entry;
  horizontal?: boolean;
}

const SuggestionsCard = ({ entry, horizontal }: SuggestionsCardProps) => {
  const { t, i18n } = useTranslation('common_blog');
  const cardImage = find_first_img(entry);
  const [image, setImage] = useState<string>(cardImage);

  if (horizontal) {
    return (
      <div className="bg-background w-44 shrink-0 snap-start overflow-hidden rounded-lg shadow-md">
        <Link href={`/${entry.category}/@${entry.author}/${entry.permlink}`}>
          {image ? (
            <div className="h-24 overflow-hidden bg-transparent">
              <img
                src={proxifyCardImage(image)}
                alt={t('cards.post_image')}
                loading="lazy"
                className="h-full w-full object-cover"
                onError={() => setImage(getDefaultImageUrl())}
              />
            </div>
          ) : (
            <div className="bg-background-secondary text-muted-foreground flex h-24 items-center justify-center text-xs">
              {t('cards.no_image')}
            </div>
          )}
          <div className="p-2">
            <h2 className="line-clamp-2 text-xs font-semibold leading-tight" dir="auto">
              {entry.title}
            </h2>
            <p className="text-muted-foreground mt-1 truncate text-[11px]" dir="ltr">
              @{entry.author}
            </p>
          </div>
        </Link>
      </div>
    );
  }

  return (
    <div className="bg-background mx-4 mb-3 flex flex-col overflow-hidden rounded-lg shadow-md">
      <Link href={`/${entry.category}/@${entry.author}/${entry.permlink}`} data-testid="post-image">
        {image ? (
          <div className="flex h-24 items-center overflow-hidden bg-transparent">
            <picture className="articles__feature-img h-full w-full">
              <source
                srcSet={proxifyCardImage(image)}
                media="(min-width: 600px)"
                onError={() => setImage(getDefaultImageUrl())}
              />
              <img
                srcSet={image}
                alt={t('cards.post_image')}
                loading="lazy"
                className="h-full w-full object-cover"
                onError={() => setImage(getDefaultImageUrl())}
              />
            </picture>
          </div>
        ) : null}
        <h2 className="p-1.5 text-xs font-semibold" dir="auto">
          {truncateTitle(entry.title)}
        </h2>
      </Link>
      <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-1.5 px-1.5 pb-1.5 text-xs">
        <Link
          href={`/${entry.category}/@${entry.author}/${entry.permlink}`}
          dir="ltr"
          className="min-w-0 max-w-full truncate"
        >
          @{entry.author}
        </Link>
        <span>·</span>
        <time dateTime={getTimeAgoDateTime(entry.created)} className="min-w-0">
          {formatCalendarDate(entry.created, i18n.language)}
        </time>
      </div>
    </div>
  );
};
export default SuggestionsCard;
