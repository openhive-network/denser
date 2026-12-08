import type { Community } from '@hive/common-hiveio-packages/wax';
import { HighlightBudget } from '@hive/renderer';
import { getLogger } from '@ui/lib/logging';
import { renderBody } from '@/blog/features/post-rendering/lib/render-body';
import { withSyntaxHighlightBudget } from '@/blog/features/post-rendering/lib/renderer';
import type { RenderedCommunityDescription } from '../rendered-description-context';

const logger = getLogger('app');

/** How much code of a description is highlighted; the rest stays plain, also in the browser. */
const MAX_HIGHLIGHTED_BLOCKS = 10;
const MAX_HIGHLIGHTED_UTF8_BYTES = 32 * 1024;
const MAX_HIGHLIGHT_MILLISECONDS = 50;

/**
 * Renders a community's description on the server, as its sidebar displays it. A description that
 * fails to render is left to the client, which renders it instead.
 */
export function renderCommunityDescription({ name, description }: Community): RenderedCommunityDescription | null {
  if (!description) return null;
  try {
    const budget = new HighlightBudget(MAX_HIGHLIGHTED_BLOCKS, MAX_HIGHLIGHTED_UTF8_BYTES, MAX_HIGHLIGHT_MILLISECONDS);
    const html = withSyntaxHighlightBudget(budget, () => renderBody(description, { author: '', communityDescription: true }));
    return { description, html };
  } catch (error) {
    logger.error(error, 'Failed to render the description of %s on the server', name);
    return null;
  }
}
