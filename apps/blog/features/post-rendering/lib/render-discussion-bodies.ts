import type { Entry } from '@hive/common-hiveio-packages/wax';
import { HighlightBudget } from '@hive/renderer';
import { isCompromisedAccount } from '@hive/ui/config/lists/compromised-accounts';
import { getLogger } from '@ui/lib/logging';
import type { RenderedBodies } from '../rendered-bodies-context';
import { renderBody } from './render-body';
import { withSyntaxHighlightBudget } from './renderer';

const logger = getLogger('app');

/**
 * How much code one page render highlights on the server. Each block is at most 16 KiB (the
 * renderer's own limit), so a page highlights at most 40 blocks, or 128 KiB of code in total;
 * the rest is sent plain and highlighted by the browser. Highlighting takes 200 ms at most: the
 * blocks left once that is spent are sent plain and highlighted by the browser too.
 */
const MAX_HIGHLIGHTED_BLOCKS_PER_PAGE = 40;
const MAX_HIGHLIGHTED_UTF8_BYTES_PER_PAGE = 128 * 1024;
const MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE = 200;

/** A body that takes this long to render on the server, blocking it meanwhile, is logged. */
const SLOW_BODY_MILLISECONDS = 500;

const getEntryKey = ({ author, permlink }: Entry) => `${author}/${permlink}`;

/** The post first, so it takes from the highlight budget before its replies. */
function orderedEntries(post: Entry | null, discussion: Record<string, Entry> | null): Map<string, Entry> {
  const entries = new Map<string, Entry>(post ? [[getEntryKey(post), post]] : []);
  for (const entry of Object.values(discussion ?? {})) {
    const key = getEntryKey(entry);
    if (!entries.has(key)) entries.set(key, entry);
  }
  return entries;
}

function logSlowBody({ author, permlink, body }: Entry, milliseconds: number): void {
  if (milliseconds < SLOW_BODY_MILLISECONDS) return;
  logger.warn(
    'Slow body: author=%s permlink=%s bytes=%d ms=%d',
    author,
    permlink,
    Buffer.byteLength(body, 'utf8'),
    Math.round(milliseconds)
  );
}

/**
 * Renders the post and the given replies of its discussion on the server, as the post page displays
 * them: only a top-level post is rendered as the page's main post. A reply not in `replies`, or a
 * body that fails to render, is left out and rendered by the client instead. So is the body of an
 * account on the compromised-accounts lists (the caller loads the on-chain one first), which the page
 * starts with hidden: a body made slow to render must not block the server on every view. Code is
 * highlighted within one budget for the whole page; a body with blocks it left plain for now is marked
 * `highlightDeferred`, for the browser's highlight worker, which ends a block that outruns its time,
 * to highlight them: blocks the budget refused (for its number or size limit, after a block the
 * highlighter had to stop, while the highlighter could not take them, as stopped on before, or for a
 * while after their time ran out in more than one render), and blocks whose time ran out or that the
 * highlighter had to stop. The blocks the server highlighted are not highlighted again.
 */
export function renderDiscussionBodies(post: Entry | null, replies: Record<string, Entry> | null): RenderedBodies {
  const budget = new HighlightBudget(
    MAX_HIGHLIGHTED_BLOCKS_PER_PAGE,
    MAX_HIGHLIGHTED_UTF8_BYTES_PER_PAGE,
    MAX_HIGHLIGHT_MILLISECONDS_PER_PAGE
  );
  const rendered: RenderedBodies = {};
  for (const [key, entry] of orderedEntries(post, replies)) {
    const { author, permlink, body, depth } = entry;
    if (!body || isCompromisedAccount(author)) continue;
    const mainPost = depth === 0;
    const refusedBefore = budget.refusedBlocks;
    const timedOutBefore = budget.timedOutBlocks;
    const startedAt = performance.now();
    try {
      const html = withSyntaxHighlightBudget(budget, () => renderBody(body, { author, permlink, mainPost }));
      const highlightDeferred = budget.refusedBlocks > refusedBefore || budget.timedOutBlocks > timedOutBefore;
      rendered[key] = { body, mainPost, html, highlightDeferred };
    } catch (error) {
      logger.error(error, 'Failed to render the body of %s on the server', key);
    } finally {
      logSlowBody(entry, performance.now() - startedAt);
    }
  }
  return rendered;
}
