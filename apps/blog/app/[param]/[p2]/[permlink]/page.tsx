import { Metadata } from 'next';
import PostContent from './content';
import { getPostCached } from '@/blog/lib/cached-api';
import { getOnChainCompromisedAccounts } from '@/blog/lib/onchain-compromised-accounts';
import { postCanonicalUrl } from '@/blog/lib/canonical-url';
import { postSeo } from '@/blog/lib/post-seo';
import { articleJsonLd, postBreadcrumbJsonLd } from '@/blog/lib/structured-data';
import { JsonLd } from '@/blog/components/json-ld';
import { isPostListed, withholdBody, withholdEntryBody } from '@/blog/lib/listed-content';
import { NOINDEX_ROBOTS } from '@/blog/lib/seo-robots';
import { getCommunity, getDiscussion, getFollowList, getListCommunityRoles } from '@transaction/lib/bridge-api';
import { isTransportError } from '@transaction/lib/wax-errors';
import { HIVE_TAGLINE } from '@transaction/lib/metadata';
import { ServiceUnavailableError } from '@/blog/lib/service-unavailable';
import { getEffectiveObserverFromCookies, getObserverFromCookies } from '@/blog/lib/auth-utils';
import { isPermlinkValid, isPostAuthorValid, isValidUserParam, postAuthorFromParam } from '@/blog/utils/validate-links';
import { notFound } from 'next/navigation';
import { getLogger } from '@ui/lib/logging';
import { isCommunity } from '@ui/lib/utils';
import { DEFAULT_OBSERVER } from '@/blog/lib/utils';
import { buildDiscussionPageSeed, parseCommentSort } from '@/blog/features/post-rendering/lib/paginate-discussion';
import { fetchUpvoteCounts, needsUpvoteCounts } from '@/blog/features/post-rendering/lib/discussion-upvotes';
import {
  ObserverProvider,
  InitialPostDataProvider,
  InitialDiscussionProvider,
  InitialCommunityProvider,
  InitialCommunityRolesProvider,
  InitialFollowListProvider
} from '@/blog/components/observer-provider';
import { RenderedBodiesProvider } from '@/blog/features/post-rendering/rendered-bodies-context';
import { renderDiscussionBodies } from '@/blog/features/post-rendering/lib/render-discussion-bodies';

const logger = getLogger('app');

const FALLBACK_METADATA: Metadata = {
  title: 'Hive',
  description: HIVE_TAGLINE,
  openGraph: {
    title: 'Hive',
    description: HIVE_TAGLINE
  }
};

// A post the GDPR, legal or DMCA lists hide shows crawlers none of its content.
const LISTED_POST_METADATA: Metadata = { ...FALLBACK_METADATA, robots: NOINDEX_ROBOTS };

interface IPostPageProps {
  params: Promise<{ param: string; p2: string; permlink: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

// generateMetadata lives on the PAGE (not the layout) on purpose: it resolves before
// the route's loading boundary starts streaming, so notFound() here still controls the
// HTTP status. Once streaming begins, the page body can no longer change it - that is
// the soft-404 mechanism behind #930. Pages (unlike layouts) also receive searchParams,
// which the ?pending post-creation escape needs. The post fetch is request-deduplicated
// with the page body via getPostCached (React cache()).
export async function generateMetadata(props: IPostPageProps): Promise<Metadata> {
  const metadata = await getPostMetadata(props);
  const { sort } = await props.searchParams;
  // The same thread in another comment order: a duplicate, whatever the value (an empty one too).
  return sort === undefined ? metadata : { ...metadata, robots: NOINDEX_ROBOTS };
}

async function getPostMetadata(props: IPostPageProps): Promise<Metadata> {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const author = isValidUserParam(params?.p2) ? postAuthorFromParam(params.p2) : null;
  if (!author) notFound();
  const permlink = params?.permlink;
  if (!(await isPostAuthorValid(author)) || !isPermlinkValid(permlink)) notFound();

  const effectiveObserver = await getEffectiveObserverFromCookies();
  let post = null;
  try {
    post = await getPostCached(author, permlink, effectiveObserver);
  } catch (error) {
    if (isTransportError(error)) {
      // #926: a transport failure is not a 404. Fall through with fallback metadata
      // and let the page body surface the ServiceUnavailable error boundary.
      logger.error(error, 'Transport error fetching post for metadata:');
      return FALLBACK_METADATA;
    }
    // Non-transport rejection: hivemind reports "post does not exist" as a JSON-RPC
    // error over HTTP 200 - treat as missing.
    logger.error(error, 'Error in generateMetadata');
  }

  // Real 404 for genuinely missing posts; the ?pending escape covers the optimistic
  // render right after post creation, before hivemind has indexed it.
  if (!post && !searchParams?.pending) notFound();

  if (!post) return FALLBACK_METADATA;
  if (isPostListed(params.param, author, permlink)) return LISTED_POST_METADATA;

  const title = post.title ? `${post.title} ` : 'Hive Blog';
  const canonical = postCanonicalUrl(post);
  const seo = postSeo(post);

  return {
    title,
    description: seo.description,
    alternates: { canonical },
    openGraph: {
      type: 'article',
      siteName: 'Hive',
      url: seo.url,
      title,
      description: seo.description,
      images: [seo.image],
      publishedTime: seo.published,
      modifiedTime: seo.modified,
      authors: [seo.authorUrl],
      section: seo.section.name,
      tags: seo.tags
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: seo.description,
      images: [seo.image]
    }
  };
}

const PostPage = async (props: IPostPageProps) => {
  const searchParams = await props.searchParams;
  const params = await props.params;

  const {
    param,
    p2,
    permlink
  } = params;

  const username = isValidUserParam(p2) ? postAuthorFromParam(p2) : null;
  if (!username) notFound();

  const community = param;
  const validUser = await isPostAuthorValid(username);
  if (!validUser) notFound();
  if (!isPermlinkValid(permlink)) notFound();

  const observer = await getObserverFromCookies();
  const effectiveObserver = await getEffectiveObserverFromCookies();

  const isLoggedIn = observer !== DEFAULT_OBSERVER;

  let postData = null;
  let discussionData = null;
  let communityData = null;
  let communityRolesData = null;
  let mutedListData = null;
  let postTransportError: unknown = null;

  try {
    // Fetch post, discussion, and optionally community and its roles in parallel.
    // The full voter list is not fetched here: the page shows only stats.total_votes
    // until the voters card is opened, which loads the list on demand.
    const [postResult, discussionResult, mutedListResult, communityResult, communityRolesResult] =
      await Promise.allSettled([
      // Use cached version — deduplicated with layout's generateMetadata within the same request
      getPostCached(username, permlink, effectiveObserver),
      getDiscussion(username, permlink, effectiveObserver),
      // Prefetch the user's muted list so comments are filtered from the first render
      isLoggedIn ? getFollowList(observer, 'muted') : Promise.resolve(null),
      isCommunity(community) ? getCommunity(community, observer) : Promise.resolve(null),
      isCommunity(community) ? getListCommunityRoles(community) : Promise.resolve(null),
      // Read by renderDiscussionBodies below: the layout, which loads it too, renders alongside this page
      getOnChainCompromisedAccounts()
    ]);

    if (postResult.status === 'fulfilled') {
      postData = postResult.value ?? null;
    } else {
      // A rejected post fetch is either a genuine "post does not exist" (hivemind returns that as
      // an HTTP-200 JSON-RPC error) or a transport failure (429/5xx/timeout/network). Only the
      // former is a real 404; a transport failure must surface as a 5xx, never a misleading 404.
      logger.error(postResult.reason, 'Error fetching post data:');
      if (isTransportError(postResult.reason)) {
        postTransportError = postResult.reason;
      }
    }

    discussionData = discussionResult.status === 'fulfilled' ? (discussionResult.value ?? null) : null;
    if (discussionResult.status === 'rejected') {
      logger.error(discussionResult.reason, 'Error fetching discussion data:');
    }
    if (isLoggedIn) {
      mutedListData = mutedListResult.status === 'fulfilled' ? (mutedListResult.value ?? null) : null;
      if (mutedListResult.status === 'rejected') {
        logger.error(mutedListResult.reason, 'Error fetching muted list:');
      }
    }

    if (isCommunity(community)) {
      communityData = communityResult.status === 'fulfilled' ? (communityResult.value ?? null) : null;
      if (communityResult.status === 'rejected') {
        logger.error(communityResult.reason, 'Error fetching community data:');
      }
      communityRolesData =
        communityRolesResult.status === 'fulfilled' ? (communityRolesResult.value ?? null) : null;
      if (communityRolesResult.status === 'rejected') {
        logger.error(communityRolesResult.reason, 'Error fetching community roles:');
      }
    }
  } catch (error) {
    logger.error(error, 'Error in PostPage:');
  }

  // A transport failure on the primary post fetch (node unreachable / overloaded / slow) must
  // surface as a 5xx via the route error boundary (ServiceUnavailable) — never a false 404 for
  // content that may well exist. See hive/denser#926.
  if (postTransportError) {
    throw new ServiceUnavailableError(postTransportError);
  }

  // Skip 404 when navigating from post creation — the client has optimistic data
  // in React Query cache that will render while Hivemind indexes the post.
  if (!postData && !searchParams?.pending) notFound();

  // Only the first comments page goes into the HTML and the RSC payload; the client fetches the
  // whole discussion when another page or sort order is requested.
  const sortParam = searchParams?.sort;
  const commentSort = parseCommentSort(Array.isArray(sortParam) ? sortParam[0] : sortParam);
  // Without them a vote-free discussion is seeded in `stats.total_votes` order, as close as it gets.
  const upvotes =
    discussionData && needsUpvoteCounts(discussionData, commentSort)
      ? await fetchUpvoteCounts(username, permlink, effectiveObserver).catch((error: unknown) => {
          logger.error(error, 'Error fetching discussion votes:');
          return null;
        })
      : null;
  const discussionPageSeed =
    discussionData && postData
      ? buildDiscussionPageSeed(discussionData, postData, commentSort, upvotes ?? undefined)
      : null;

  // Bodies are rendered here so the client hydrates their HTML instead of loading the
  // renderer and rendering them again. Only the seeded page's replies are rendered; later pages
  // render on the client when shown.
  // A listed post's page shows no body, so nothing of it goes into the HTML or the structured data.
  const listed = isPostListed(community, username, permlink);
  const renderedBodies = listed ? {} : renderDiscussionBodies(postData, discussionPageSeed?.entries ?? null);
  const seo = postData && !listed ? postSeo(postData) : null;
  // Nor does its body go into the seeded data: the edit form fetches it on the client.
  const seededPost = postData && listed ? withholdBody(postData) : postData;
  const seededDiscussion =
    discussionPageSeed && listed
      ? { ...discussionPageSeed, entries: withholdEntryBody(discussionPageSeed.entries, username, permlink) }
      : discussionPageSeed;

  // Pass data directly via context instead of Hydrate/dehydrate.
  // React Query v4's <Hydrate> has compatibility issues with Next.js App Router
  // streaming SSR where dehydrated state doesn't reliably reach the browser
  // query client, causing unnecessary client-side refetches and spinners.
  return (
    <>
      {seo ? (
        <>
          <JsonLd data={articleJsonLd(seo)} />
          <JsonLd data={postBreadcrumbJsonLd(seo)} />
        </>
      ) : null}
      <ObserverProvider value={observer} effectiveValue={effectiveObserver}>
        <InitialPostDataProvider value={seededPost}>
          <InitialDiscussionProvider value={seededDiscussion}>
            <InitialCommunityProvider value={communityData}>
              <InitialCommunityRolesProvider value={communityRolesData}>
                <InitialFollowListProvider value={mutedListData}>
                  <RenderedBodiesProvider value={renderedBodies}>
                    <PostContent />
                  </RenderedBodiesProvider>
                </InitialFollowListProvider>
              </InitialCommunityRolesProvider>
            </InitialCommunityProvider>
          </InitialDiscussionProvider>
        </InitialPostDataProvider>
      </ObserverProvider>
    </>
  );
};
export default PostPage;
