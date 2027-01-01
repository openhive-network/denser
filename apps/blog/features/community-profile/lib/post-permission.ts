/** Hivemind's community types (`type_id`): a topic is open, a journal and a council take posts from members only. */
const JOURNAL_TYPE_ID = 2;
const COUNCIL_TYPE_ID = 3;
const MEMBERS_ONLY_TYPE_IDS = [JOURNAL_TYPE_ID, COUNCIL_TYPE_ID];

const MEMBER_ROLES = ['member', 'mod', 'admin', 'owner'];

export type PostRestriction = 'muted' | 'members_only';

/**
 * Why hivemind would refuse the viewer's top-level post in a community, or null when it takes it.
 * Subscribing plays no part: it leaves the viewer a guest.
 * @param typeId the community's `type_id`
 * @param viewerRole the viewer's `context.role` in it; null when signed out or not yet known, which restricts nothing
 */
export function getPostRestriction(typeId: number, viewerRole: string | null): PostRestriction | null {
  if (viewerRole === null) return null;
  if (viewerRole === 'muted') return 'muted';
  if (MEMBERS_ONLY_TYPE_IDS.includes(typeId) && !MEMBER_ROLES.includes(viewerRole)) return 'members_only';
  return null;
}
