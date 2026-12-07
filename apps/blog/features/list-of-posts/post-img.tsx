'use client';

import { useState } from 'react';
import clsx from 'clsx';
import { Link } from '@hive/ui';
import { getDefaultImageUrl } from '@ui/lib/avatar-utils';
import type { CardEntry } from './lib/card-entry';
import { isCardGray } from './lib/card-image';
import { useTranslation } from '@/blog/i18n/client';

export default function PostImage({ post, isPriority = false }: { post: CardEntry; isPriority?: boolean }) {
  const { t } = useTranslation('common_blog');
  const [image, setImage] = useState<string>(post.cardImage);

  return (
    <>
      {image ? (
        <Link
          href={`/${post.category}/@${post.author}/${post.permlink}`}
          data-testid="post-image"
          className={clsx({ hidden: isCardGray(post) })}
        >
          <div className="relative flex h-[210px] items-center overflow-hidden bg-transparent sm:h-[360px] md:mr-3.5 md:max-h-[80px] md:w-fit md:min-w-[130px] md:max-w-[130px]">
            <picture className="articles__feature-img h-ful w-full">
              <source
                srcSet={image}
                media="(min-width: 1000px)"
                onError={() => setImage(getDefaultImageUrl())}
              />
              <img
                srcSet={image}
                alt={t('cards.post_image')}
                loading={isPriority ? 'eager' : 'lazy'}
                fetchPriority={isPriority ? 'high' : undefined}
                className="w-full"
                onError={() => setImage(getDefaultImageUrl())}
              />
            </picture>
          </div>
        </Link>
      ) : null}
    </>
  );
}
