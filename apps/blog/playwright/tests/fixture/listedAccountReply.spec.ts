import { test, expect } from '../support/fixture-proxy-test';
import { PostPage } from '../support/pages/postPage';
import enBlog from '../../../locales/en/common_blog.json';

/**
 * The reply of an account on the compromised-accounts list: the server leaves its body out of the
 * rendered HTML, the page shows it collapsed, and the browser renders it when the reader reveals it.
 *
 *   LISTED-REPLY-01 – no server HTML of the listed reply's body, its neighbour's is there; revealed,
 *                     the body appears with its note and its link as plain text
 *
 * Fixtures: `liteSocial` (read-only), whose recorded discussion of a swarmpost post holds a real
 * airdrop scam reply by hellene8, on the in-repo list, and lett's warning about it.
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- listedAccountReply
 */

test.use({ fixtureTestName: 'liteSocial' });

const POST_PATH = '/hive-107705/@swarmpost/swarm-post-2026-10-19/';
const LISTED_TEXT = 'Rumors are true';
const NEIGHBOUR_HTML = 'This comment is a <strong>SCAM</strong>';

test('LISTED-REPLY-01: a listed account reply is rendered only when the reader reveals it', async ({ page }) => {
  const postPage = new PostPage(page);
  const response = await page.goto(POST_PATH, { waitUntil: 'domcontentloaded' });
  // The page data carries rendered bodies as JSON, which escapes the angle brackets
  const serverHtml = ((await response?.text()) ?? '').replaceAll('\\u003c', '<').replaceAll('\\u003e', '>');
  expect(serverHtml).toContain(NEIGHBOUR_HTML);
  // The markdown is there for the browser to render, no element made from it
  expect(serverHtml).toContain(LISTED_TEXT);
  expect(serverHtml).not.toContain(`>${LISTED_TEXT}`);
  await postPage.waitForPostHydration();

  const body = page.locator('#articleBody').filter({ hasText: LISTED_TEXT });
  const reveal = page.getByText(enBlog.cards.comment_card.reveal_comment);
  await expect(reveal).toHaveCount(1);
  await expect(reveal).toContainText(enBlog.cards.comment_card.reason_compromised);
  await expect(body).toHaveCount(0);

  await reveal.click();
  await expect(body).toBeVisible();
  await expect(page.getByText(enBlog.global.compromised_account_note)).toBeVisible();
  await expect(body.getByText('claim page')).toBeVisible();
  await expect(body.getByRole('link')).toHaveCount(0);
});
