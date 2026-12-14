/** A permlink for a new reply to `parentAuthor`'s post or comment, unique to the millisecond it is drawn. */
export function newReplyPermlink(parentAuthor: string, now = Date.now()): string {
  return `re-${parentAuthor.replaceAll('.', '-')}-${now}`;
}
