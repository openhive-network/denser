/**
 * A URL taken from an API answer (a post's `url`) as a link target: only a path of this site
 * ("/category/@author/permlink#@author/reply"). hivemind builds that field from the post's own names,
 * but an API node can answer anything; another site or another scheme becomes "#".
 */
export const sitePath = (url: unknown): string =>
  typeof url === 'string' && /^\/(?![/\\])[^\\\s]*$/.test(url) ? url : '#';
