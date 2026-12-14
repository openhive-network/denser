import { useRef } from 'react';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { useTranslation } from '@/blog/i18n/client';
import { transactionService } from '@transaction/lib/lazy-transaction-service';
import { Preferences, Entry } from '@hive/common-hiveio-packages/wax';
import type { CommentBodyMetadata } from '@transaction/lib/comment-metadata';
import { getLogger } from '@ui/lib/logging';
import { CONFIRM_IN_BACKGROUND, useOperationMutation } from '@ui/components/hooks/use-operation-mutation';
import { RetryValues } from '@ui/lib/retry-values';
import { newReplyPermlink } from '@transaction/lib/reply-permlink';
import {
  readServerCommentJsonMetadata,
  ServerCopyUnavailableError,
  signOverServerCopy
} from '@/blog/lib/server-copy';
import { scheduleValidatedRefetch } from '@/blog/lib/react-query';
import { useBackgroundConfirmation } from '@/blog/components/hooks/use-background-confirmation';
import { setStorageItem, removeStorageItem, StorageTTL } from '@ui/lib/storage-with-ttl';
import { withConfirmedReply, withOptimisticReply } from '../lib/optimistic-comment';
import {
  type Discussion,
  type DiscussionParams,
  discussionKey,
  fetchDiscussion,
  restoreDiscussion,
  snapshotDiscussion,
  updateDiscussion
} from '../lib/discussion-cache';

const logger = getLogger('app');

// A retry after a failed reply keeps its permlink, also across a remount of the reply form or a reload: the same
// transaction is sent again, or the reply edited. Released once the attempt settles, so the next reply is new.
const keptReplyPermlinks = new RetryValues<string>({
  name: 'reply-permlinks',
  isValue: (value): value is string => typeof value === 'string'
});

// The json_metadata a failed edit merged into, so its retry signs the same operation
const keptCommentCopies = new RetryValues<unknown>({
  name: 'comment-metadata',
  isValue: (value): value is unknown => value !== undefined
});

type CommentParams = DiscussionParams & {
  parentAuthor: string;
  parentPermlink: string;
  body: string;
  reputation: number;
  preferences: Preferences;
};
type UpdateCommentParams = DiscussionParams & {
  parentAuthor: string;
  parentPermlink: string;
  permlink: string;
  body: string;
};
type DeleteCommentParams = DiscussionParams & { permlink: string };

// The renderer is loaded on demand, as for post bodies, to keep it off the page's initial bundle
async function extractBodyMetadata(body: string): Promise<CommentBodyMetadata> {
  const { extractContentMetadata } = await import('@hive/renderer');
  return extractContentMetadata(body);
}

/** Makes comment transaction; the reply shows, fully interactive, before the broadcast. */
export function useCommentMutation() {
  const { t } = useTranslation('common_blog');
  const { username } = useUserClient().user;
  const cleanupRef = useRef<(() => void) | null>(null);
  const confirmInBackground = useBackgroundConfirmation('comment');
  const shadowKey = ({ parentAuthor, parentPermlink }: CommentParams) =>
    `shadow-reply-${username}-${parentAuthor}-${parentPermlink}`;

  return useOperationMutation({
    name: 'useCommentMutation',
    optimistic: async (params: CommentParams, queryClient) => {
      const { parentAuthor, parentPermlink, body } = params;
      const snapshot = await snapshotDiscussion(queryClient, params, cleanupRef);
      const bodyMetadata = await extractBodyMetadata(body);
      const reply = { username, reputation: params.reputation, parentAuthor, parentPermlink, body, bodyMetadata };
      const { updatedData, tempPermlink } = withOptimisticReply(snapshot.prevData, reply);
      queryClient.setQueryData<Discussion>(snapshot.queryKey, updatedData);
      logger.info('Optimistic comment added: %o', { tempPermlink, queryKey: snapshot.queryKey });
      // Shadow draft: insurance against a tab crash before Hivemind indexes the reply
      setStorageItem(shadowKey(params), { body, parentAuthor, parentPermlink }, StorageTTL.SHADOW_DRAFT);
      return snapshot;
    },
    run: async ({ parentAuthor, parentPermlink, body, preferences }: CommentParams) => {
      const retryScope = `${username}/${parentAuthor}/${parentPermlink}`;
      try {
        const result = await transactionService.comment(
          parentAuthor,
          parentPermlink,
          keptReplyPermlinks.take(retryScope, () => newReplyPermlink(parentAuthor)),
          body,
          await extractBodyMetadata(body),
          preferences,
          CONFIRM_IN_BACKGROUND
        );
        keptReplyPermlinks.release(retryScope);
        return result;
      } catch (error) {
        keptReplyPermlinks.failed(retryScope, error);
        throw error;
      }
    },
    onSuccess: (data, params, queryClient) => {
      const { parentAuthor, parentPermlink, body } = params;
      confirmInBackground(data, () =>
        queryClient.setQueryData<Discussion>(discussionKey(params), (discussion: Discussion | undefined) =>
          withConfirmedReply(discussion, { username, parentAuthor, parentPermlink, body })
        )
      );
      const isOwnReply = (e: Entry) => e.author === username && e.parent_permlink === parentPermlink;
      const prevData = queryClient.getQueryData<Discussion>(discussionKey(params));
      const prevRealCommentCount = Object.values(prevData ?? {}).filter(
        (e) => isOwnReply(e) && !e._optimistic
      ).length;
      // Validated refetch: a stale Hivemind response must not overwrite the optimistic reply
      cleanupRef.current = scheduleValidatedRefetch(
        queryClient,
        discussionKey(params),
        () => fetchDiscussion(params),
        (freshData) =>
          !!freshData && Object.values(freshData).filter(isOwnReply).length > prevRealCommentCount,
        undefined,
        { onValidated: () => removeStorageItem(shadowKey(params)) }
      );
    },
    rollback: (context, params, queryClient) => {
      if (!context) return;
      if (context.prevData) restoreDiscussion(queryClient, context);
      else queryClient.removeQueries({ queryKey: context.queryKey });
      removeStorageItem(shadowKey(params));
    },
    successToast: () => ({
      title: t('post_content.comment_toasts.posted_title'),
      description: t('post_content.comment_toasts.posted_description')
    })
  });
}

export function useUpdateCommentMutation() {
  const { t } = useTranslation('common_blog');
  const { username } = useUserClient().user;
  const cleanupRef = useRef<(() => void) | null>(null);
  const confirmInBackground = useBackgroundConfirmation('comment');

  return useOperationMutation({
    name: 'useUpdateCommentMutation',
    optimistic: async (params: UpdateCommentParams, queryClient) => {
      const { permlink, body } = params;
      const snapshot = await snapshotDiscussion(queryClient, params, cleanupRef);
      updateDiscussion(queryClient, snapshot, (entries) =>
        entries.map(([key, post]) => [key, post.permlink === permlink ? { ...post, body } : post])
      );
      return snapshot;
    },
    run: async ({ parentAuthor, parentPermlink, permlink, body }: UpdateCommentParams) => {
      const bodyMetadata = await extractBodyMetadata(body);
      return signOverServerCopy(
        `${username}/${permlink}`,
        keptCommentCopies,
        () => readServerCommentJsonMetadata(username, permlink),
        (current) =>
          transactionService.updateComment(
            parentAuthor,
            parentPermlink,
            permlink,
            body,
            bodyMetadata,
            current,
            CONFIRM_IN_BACKGROUND
          )
      );
    },
    onSuccess: (data, params, queryClient) => {
      const { permlink, body } = params;
      confirmInBackground(data);
      cleanupRef.current = scheduleValidatedRefetch(
        queryClient,
        discussionKey(params),
        () => fetchDiscussion(params),
        (freshData) => {
          if (!freshData) return false;
          const comment = Object.values(freshData).find(
            (e) => e.permlink === permlink && e.author === username
          );
          return !!comment && comment.body === body;
        }
      );
    },
    rollback: (context, _params, queryClient) => restoreDiscussion(queryClient, context),
    successToast: () => ({
      title: t('post_content.comment_toasts.updated_title'),
      description: t('post_content.comment_toasts.updated_description')
    }),
    errorToast: (error) =>
      error instanceof ServerCopyUnavailableError
        ? {
            title: t('post_content.comment_toasts.update_not_saved_title'),
            description: t('post_content.comment_toasts.update_not_saved_description')
          }
        : null,
    invalidate: ({ permlink, observer }) => [['postData', username, permlink, observer]],
    invalidateDelays: [8000, 16000, 30000]
  });
}

export function useDeleteCommentMutation() {
  const { t } = useTranslation('common_blog');
  const cleanupRef = useRef<(() => void) | null>(null);
  const confirmInBackground = useBackgroundConfirmation('comment');

  return useOperationMutation({
    name: 'useDeleteCommentMutation',
    optimistic: async (params: DeleteCommentParams, queryClient) => {
      const snapshot = await snapshotDiscussion(queryClient, params, cleanupRef);
      updateDiscussion(queryClient, snapshot, (entries) =>
        entries.filter(([_, post]) => post.permlink !== params.permlink)
      );
      return snapshot;
    },
    run: ({ permlink }: DeleteCommentParams) => transactionService.deleteComment(permlink, CONFIRM_IN_BACKGROUND),
    onSuccess: (data, params, queryClient) => {
      confirmInBackground(data);
      cleanupRef.current = scheduleValidatedRefetch(
        queryClient,
        discussionKey(params),
        () => fetchDiscussion(params),
        (freshData) => !!freshData && !Object.values(freshData).some((e) => e.permlink === params.permlink),
        [4000, 10000, 20000]
      );
    },
    rollback: (context, _params, queryClient) => restoreDiscussion(queryClient, context),
    successToast: () => ({
      title: t('post_content.comment_toasts.deleted_title'),
      description: t('post_content.comment_toasts.deleted_description')
    })
  });
}
