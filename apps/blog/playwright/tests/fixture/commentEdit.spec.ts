import { test, expect } from '../support/fixture-proxy-test';
import {
  installBroadcastInterceptor,
  expectCommentOperation
} from '../support/fixture-auth/broadcast-interceptor';
import { PostPage } from '../support/pages/postPage';
import {
  VOTER,
  POST_AUTHOR,
  POST_PERMLINK,
  OWN_COMMENT_AUTHOR,
  OWN_COMMENT_TOP_LEVEL_PERMLINK,
  gotoPostLoggedIn,
  ownCommentEditButton,
  ownCommentDescription,
  ownCommentEditor,
  openReplyEditor,
  typeIntoReplyEditor,
  submitReply
} from '../support/commentingContext';
import {
  commentJsonMetadataOf,
  failBlogRoute,
  forgeBrowserCommentMetadata
} from '../support/forgedNodeAnswers';
import { toastRegion } from '../support/toasts';

/**
 * Comment edit — own top-level comment (§5 CMT-03).
 *
 * Runs against `commenting_ownTopLevel/` — the variant generator
 * injects a `guest4test/re-gtg-test-1` entry into bridge.get_discussion
 * with parent=post, depth=1, payout_at far-future. UI then renders the
 * edit/delete buttons for that card (visible only when
 * `comment.author === user.username`).
 *
 * Edit flow: clicking edit toggles ReplyTextbox into editMode — the new
 * body is broadcast as `comment_operation` with the EXISTING permlink
 * (no `re-…-<timestamp>` template), reusing the same parent linkage.
 */

test.use({
  fixtureTestName: 'commenting_ownTopLevel',
  authenticatedUser: {}
});

test.describe('Comment editing — own comment (§5)', () => {
  test('CMT-03: edit own top-level comment', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await gotoPostLoggedIn(page);

    const postPage = new PostPage(page);
    const editBtn = ownCommentEditButton(
      postPage,
      OWN_COMMENT_TOP_LEVEL_PERMLINK
    );
    const editor = ownCommentEditor(postPage, OWN_COMMENT_TOP_LEVEL_PERMLINK);
    await openReplyEditor(editBtn, editor);

    const newBody = 'CMT-03 fixture-test edited body';
    await typeIntoReplyEditor(page, newBody, { clearFirst: true, editor });
    await submitReply(page);

    await broadcast.waitForCount(1);
    expectCommentOperation(broadcast.calls[0], {
      // Edit reuses parent linkage from the original comment.
      parent_author: POST_AUTHOR,
      parent_permlink: POST_PERMLINK,
      author: OWN_COMMENT_AUTHOR,
      // updateComment passes the EXISTING permlink — no template,
      // so we assert exact equality (regression catch on TX-01).
      permlink: OWN_COMMENT_TOP_LEVEL_PERMLINK,
      // `body` carried as-is when MdEditor's text matches what was
      // typed and no markdown autoformatting kicks in.
      body: newBody
    });

    // Sanity — voter is the author, not somebody else.
    expect(broadcast.calls[0].method).toBe(
      'network_broadcast_api.broadcast_transaction'
    );
    const op = (broadcast.calls[0].params as {
      trx: { operations: { value: { author: string } }[] };
    }).trx.operations[0].value;
    expect(op.author).toBe(VOTER);

    // Optimistic UI: useUpdateCommentMutation.onMutate replaces the
    // comment's body in the React Query cache before the broadcast
    // resolves; the success path then calls onSetReply(false) which
    // closes the editor. So after submit:
    //   - the editor disappears,
    //   - the new body shows up in comment-card-description.
    await expect(
      ownCommentEditor(postPage, OWN_COMMENT_TOP_LEVEL_PERMLINK)
    ).toBeHidden();
    await expect(
      ownCommentDescription(postPage, OWN_COMMENT_TOP_LEVEL_PERMLINK)
    ).toContainText(newBody);
  });

  // The edit merges into the comment's json_metadata as the blog's server reads it
  // (`GET /api/comment-metadata`, recorded in 0015-bridge.get_post.json), never into the copy
  // the browser's node answered.
  test('CMT-03b: an edit signs the server\'s json_metadata, not keys the browser\'s node added', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    const browserNode = await forgeBrowserCommentMetadata(page, OWN_COMMENT_AUTHOR, OWN_COMMENT_TOP_LEVEL_PERMLINK, (metadata) => {
      metadata.canonical_url = 'https://evil.example/x';
      metadata.lc_forged = 1;
    });
    await gotoPostLoggedIn(page);

    const postPage = new PostPage(page);
    // A comment sort the server did not render: the page reads the discussion from the browser's node
    await postPage.getCommentFilter.click();
    await postPage.getCommentFilterList.getByRole('option', { name: 'Age' }).click();
    await expect.poll(browserNode.forged, { message: "the browser's discussion answer was forged" }).toBeGreaterThan(0);

    const editor = ownCommentEditor(postPage, OWN_COMMENT_TOP_LEVEL_PERMLINK);
    await openReplyEditor(ownCommentEditButton(postPage, OWN_COMMENT_TOP_LEVEL_PERMLINK), editor);
    await typeIntoReplyEditor(page, 'CMT-03b edited body', { clearFirst: true, editor });
    await submitReply(page);

    await broadcast.waitForCount(1);
    const metadata = commentJsonMetadataOf(broadcast.calls[0].params);
    expect(metadata).not.toHaveProperty('canonical_url');
    expect(metadata).not.toHaveProperty('lc_forged');
    // Keys of the server's copy outside the six an edit manages are kept
    expect(metadata.other_app).toEqual({ pinned: true });
    expect(metadata.format).toBe('markdown');
  });

  test('CMT-03c: with the server\'s copy unavailable nothing is signed and the editor keeps the edit', async ({ page }) => {
    const broadcast = await installBroadcastInterceptor(page);
    await failBlogRoute(page, 'comment-metadata');
    await gotoPostLoggedIn(page);

    const postPage = new PostPage(page);
    const editor = ownCommentEditor(postPage, OWN_COMMENT_TOP_LEVEL_PERMLINK);
    await openReplyEditor(ownCommentEditButton(postPage, OWN_COMMENT_TOP_LEVEL_PERMLINK), editor);
    const newBody = 'CMT-03c edit kept';
    await typeIntoReplyEditor(page, newBody, { clearFirst: true, editor });
    await submitReply(page);

    await expect(toastRegion(page).getByText('Comment not saved', { exact: true })).toBeVisible();
    await expect(editor).toContainText(newBody);
    expect(broadcast.calls).toHaveLength(0);
  });
});
