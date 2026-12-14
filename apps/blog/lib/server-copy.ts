import { fetchJson } from '@smart-signer/lib/fetch-json';
import type { PostingMetadataResponse } from '@smart-signer/lib/api-handlers/accounts/posting-metadata';
import type { CommentMetadataResponse } from '@smart-signer/lib/api-handlers/posts/comment-metadata';
import type { RetryValues } from '@ui/lib/retry-values';
import { appApiPath } from '@ui/lib/app-api-path';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('app');

/** The blog's server could not answer the copy a save merges into, or does not know it: nothing was signed. */
export class ServerCopyUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super("The blog's server could not answer the metadata to save into; nothing was signed", options);
    this.name = 'ServerCopyUnavailableError';
  }
}

/** Where a copy an attempt signed over is kept for its retry: a `RetryValues`. */
export type KeptServerCopies<T> = Pick<RetryValues<T>, 'peek' | 'take' | 'release' | 'failed'>;

async function readCopy<T>(readServerCopy: () => Promise<T>): Promise<T> {
  try {
    return await readServerCopy();
  } catch (error) {
    logger.error(error, "Reading the metadata to save into from the blog's server failed; nothing was signed");
    throw new ServerCopyUnavailableError({ cause: error });
  }
}

/**
 * `sign` run over the copy `readServerCopy` answers, read from the blog's server, which reads only the
 * operator's API nodes (DR-009), never from the node the browser uses. A retry of a failed attempt gets
 * the copy that attempt signed over, kept per `scope` in `kept` without reading it again, so it signs
 * the same operation and a transaction that may still apply is sent again rather than another one.
 *
 * @throws {ServerCopyUnavailableError} when `readServerCopy` fails (the server cannot answer, or does
 *   not know the account or comment); `sign` is not called.
 */
export async function signOverServerCopy<T, TResult>(
  scope: string,
  kept: KeptServerCopies<T>,
  readServerCopy: () => Promise<T>,
  sign: (copy: T) => Promise<TResult>
): Promise<TResult> {
  const copy = kept.peek(scope) ?? (await readCopy(readServerCopy));
  try {
    const result = await sign(kept.take(scope, () => copy));
    kept.release(scope);
    return result;
  } catch (error) {
    kept.failed(scope, error);
    throw error;
  }
}

/** The `posting_json_metadata` of `account` as the blog's server reads it (`GET /api/posting-metadata`). */
export async function readServerPostingJsonMetadata(account: string): Promise<string> {
  const answer = await fetchJson<Partial<PostingMetadataResponse> | null>(
    appApiPath(`/api/posting-metadata?account=${encodeURIComponent(account)}`),
    { cache: 'no-store' }
  );
  const postingJsonMetadata = answer?.postingJsonMetadata;
  if (typeof postingJsonMetadata !== 'string') throw new Error(`No posting_json_metadata in the answer for ${account}`);
  return postingJsonMetadata;
}

/** The `json_metadata` of a comment as the blog's server reads it (`GET /api/comment-metadata`). */
export async function readServerCommentJsonMetadata(author: string, permlink: string): Promise<unknown> {
  const query = new URLSearchParams({ author, permlink });
  const answer = await fetchJson<Partial<CommentMetadataResponse> | null>(
    appApiPath(`/api/comment-metadata?${query}`),
    { cache: 'no-store' }
  );
  if (!answer || !('jsonMetadata' in answer)) throw new Error(`No json_metadata in the answer for ${author}/${permlink}`);
  return answer.jsonMetadata;
}
