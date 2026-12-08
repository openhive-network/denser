import { Metadata } from 'next';
import { getCommunity } from '@transaction/lib/bridge-api';
import { HIVE_TAGLINE } from '@transaction/lib/metadata';
import { joinSentences } from '@ui/lib/locale-format';
import { getLogger } from '@ui/lib/logging';
import { DEFAULT_SHARE_IMAGE_PATH } from '@ui/lib/share-image';
import { isCommunity } from '@ui/lib/utils';
import { getTranslation } from '@/blog/i18n/server';

const logger = getLogger('app');

const SECTION_TITLE_KEYS: Record<string, string> = {
  trending: 'page_titles.sections.trending',
  hot: 'page_titles.sections.hot',
  created: 'page_titles.sections.created',
  muted: 'page_titles.sections.muted',
  pending: 'page_titles.sections.pending',
  roles: 'page_titles.sections.roles'
};

export async function buildCommunityTagMetadata(
  params: { tag: string },
  sort: string,
  section: string = sort
): Promise<Metadata> {
  const tag = params.tag;
  const { t, locale } = await getTranslation('common_blog');
  const sectionKey = SECTION_TITLE_KEYS[section];
  const sectionLabel = sectionKey ? t(sectionKey) : section;
  const alternates = { canonical: `/${sort}/${tag}` };
  const fallbackDescription = joinSentences([t('page_titles.community_description', { community: tag }), HIVE_TAGLINE], locale);

  if (!isCommunity(tag)) return { title: `#${tag}${sectionLabel ? ` / ${sectionLabel}` : ''} - Hive`, alternates };

  try {
    const data = await getCommunity(tag);

    const communityName = data?.title ?? data?.name ?? tag;
    const titleSection = sectionLabel ? ` / ${sectionLabel}` : '';
    const title = `${communityName}${titleSection} - Hive`;
    const description = data?.description || fallbackDescription;
    const image = data?.avatar_url || DEFAULT_SHARE_IMAGE_PATH;

    return {
      title,
      description,
      alternates,
      openGraph: {
        title,
        description,
        images: [image]
      },
      twitter: {
        card: 'summary_large_image',
        title,
        description,
        images: [image]
      }
    };
  } catch (error) {
    logger.error(error, 'Error in buildCommunityTagMetadata:');
  }
  return {
    title: `#${tag}${sectionLabel ? ` / ${sectionLabel}` : ''} - Hive`,
    description: fallbackDescription,
    alternates,
    openGraph: {
      title: `#${tag}${sectionLabel ? ` / ${sectionLabel}` : ''} - Hive`,
      description: fallbackDescription,
      images: [DEFAULT_SHARE_IMAGE_PATH]
    }
  };
}
