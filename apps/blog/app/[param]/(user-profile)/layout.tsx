import ProfileLayout from '@/blog/features/layouts/user-profile/profile-layout';
import { ReactNode } from 'react';
import { Metadata } from 'next';
import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { getQueryClient } from '@/blog/lib/react-query';
import { getProfileAccount, getProfileGlobalProperties, getProfileReputations } from '@/blog/lib/profile-cache';
import { getTwitterInfo, isThirdPartyApiEnabled } from '@transaction/lib/custom-api';
import { HIVE_TAGLINE } from '@transaction/lib/metadata';
import { DEFAULT_SHARE_IMAGE_PATH } from '@ui/lib/share-image';
import { parseSocialLinks } from '@/blog/features/layouts/user-profile/lib/social-links';
import { isValidAccountNameFormat } from '@transaction/lib/validation';
import { isTransportError } from '@transaction/lib/wax-errors';
import { ServiceUnavailableError } from '@/blog/lib/service-unavailable';
import { notFound } from 'next/navigation';
import { getLogger } from '@ui/lib/logging';
import { getPageNotFoundMetadata } from '@/blog/lib/not-found-metadata';
import { getTranslation } from '@/blog/i18n/server';
import { isProfileListed } from '@/blog/lib/listed-content';
import { postAuthorFromParam, postAuthorKind } from '@/blog/features/lite-account/lite-did';
import LiteProfileRoute, { getLiteProfileMetadata } from '@/blog/features/lite-account/lite-profile-route';

const logger = getLogger('app');

export async function generateMetadata(props: { params: Promise<{ param: string }> }): Promise<Metadata> {
  const params = await props.params;
  const raw = params.param;
  const author = postAuthorFromParam(raw);
  if (author && postAuthorKind(author) === 'lite') return getLiteProfileMetadata(author);
  // Only process if it looks like a username (starts with @ or %40)
  if (!raw.startsWith('@') && !raw.startsWith('%40')) {
    return getPageNotFoundMetadata();
  }
  const username = raw.startsWith('%40') ? raw.replace('%40', '') : raw.replace('@', '');
  if (!(await isValidAccountNameFormat(username))) {
    return getPageNotFoundMetadata();
  }
  try {
    // Deduplicated with Layout's prefetch within the same request
    const account = await getProfileAccount(username);
    if (!account?.name) {
      return getPageNotFoundMetadata();
    }
    // The profile of an account the GDPR or legal list hides shows neither its image nor its about text.
    const listed = isProfileListed(username);
    const image = (!listed && account?.profile?.profile_image) || DEFAULT_SHARE_IMAGE_PATH;
    const about = (!listed && account?.profile?.about) || `Profile of @${username} on Hive.`;
    const { t } = await getTranslation('common_blog');
    const title = t('page_titles.user_blog', { username });
    return {
      title: {
        default: title,
        template: '%s - Hive'
      },
      description: about,
      openGraph: {
        type: 'profile',
        siteName: 'Hive',
        username,
        title,
        description: about,
        images: [image]
      },
      twitter: {
        card: 'summary_large_image',
        title,
        description: about,
        images: [image]
      }
    };
  } catch (error) {
    logger.error(error, 'Error in generateMetadata:');
    return {
      title: { absolute: 'Hive' },
      description: HIVE_TAGLINE,
      openGraph: {
        title: 'Hive',
        description: HIVE_TAGLINE
      }
    };
  }
}

const Layout = async (props: { children: ReactNode; params: Promise<{ param: string }> }) => {
  const params = await props.params;

  const {
    children
  } = props;

  const queryClient = getQueryClient();
  const { param } = params;
  const author = postAuthorFromParam(param);
  if (author && postAuthorKind(author) === 'lite') return <LiteProfileRoute did={author}>{children}</LiteProfileRoute>;

  // Only process if it looks like a username (starts with @ or %40)
  if (!param.startsWith('@') && !param.startsWith('%40')) {
    notFound();
  }

  const username = param.startsWith('%40') ? param.replace('%40', '') : param.replace('@', '');

  // Layer 1: Format validation (cheap, WASM-based, no API call)
  const validFormat = await isValidAccountNameFormat(username);
  if (!validFormat) {
    notFound();
  }

  // Layer 2: Existence check (API call) - fixes 500 for nonexistent users
  // Uses getProfileAccount for request-level dedup with generateMetadata.
  // A lookup that failed says nothing about whether the account exists: answer 503, never a 404.
  const account = await getProfileAccount(username).catch((error: unknown) => {
    throw isTransportError(error) ? new ServiceUnavailableError(error) : error;
  });
  if (!account || !account.name) {
    notFound();
  }

  try {
    const prefetchPromises = [
      // Seed React Query cache with already-fetched account data (no extra API call). Not for an
      // account the GDPR or legal list hides: its about text and metadata stay out of the HTML, and
      // the client reads the account itself.
      isProfileListed(username)
        ? Promise.resolve()
        : queryClient.prefetchQuery({
            queryKey: ['profileData', username],
            queryFn: () => account
          }),
      queryClient.prefetchQuery({
        queryKey: ['accountReputationData', username],
        queryFn: () => getProfileReputations(username)
      }),
      queryClient.prefetchQuery({
        queryKey: ['dynamicGlobalData'],
        queryFn: () => getProfileGlobalProperties()
      })
    ];

    // Only prefetch Twitter data if third-party APIs are enabled and the account
    // has no on-chain X handle (the profile shows that one instead)
    const hasOnChainX = parseSocialLinks(account.posting_json_metadata).some((link) => link.key === 'x');
    if (isThirdPartyApiEnabled() && !hasOnChainX) {
      prefetchPromises.push(
        queryClient.prefetchQuery({
          queryKey: ['twitterData', username],
          queryFn: () => getTwitterInfo(username)
        })
      );
    }

    await Promise.all(prefetchPromises);
  } catch (error) {
    logger.error(error, 'Error in Layout:');
  }
  const dehydratedState = dehydrate(queryClient);
  queryClient.clear();
  return (
    <HydrationBoundary state={dehydratedState}>
      <ProfileLayout>{children}</ProfileLayout>
    </HydrationBoundary>
  );
};

export default Layout;
