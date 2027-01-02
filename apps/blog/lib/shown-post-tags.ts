interface TaggedPost {
  category?: string;
  community?: string;
  json_metadata?: { tags?: unknown };
}

/**
 * The tags listed under a post: without its category and community, which the page shows elsewhere.
 * The metadata is whatever the author's app wrote, so entries that are not text are left out.
 */
export function shownPostTags(post: TaggedPost): string[] {
  const tags = post.json_metadata?.tags;
  if (!Array.isArray(tags)) return [];
  const shown = tags.filter(
    (tag): tag is string =>
      typeof tag === 'string' && tag !== '' && tag !== post.category && tag !== post.community
  );
  return [...new Set(shown)];
}
