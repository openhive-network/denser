import createHttpError from 'http-errors';
import type { NextApiHandler } from 'next';
import { getReadChain } from '@transaction/lib/chain';
import { isPostDeletedError } from '@transaction/lib/deleted-post';
import { JsonRpcApiError } from '@transaction/lib/read-client';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';

/** What `GET /api/comment-metadata?author=<name>&permlink=<permlink>` answers for a comment that exists. */
export interface CommentMetadataResponse {
  jsonMetadata: unknown;
}

/** The chain's limit on a permlink, in characters; it takes any UTF-8 within it, so old permlinks vary. */
const MAX_PERMLINK_LENGTH = 255;
/** hivemind's "invalid parameters" code, which it answers a post that does not exist with. */
const INVALID_PARAMETERS_CODE = -32602;
/**
 * hivemind's text for a post that does not exist: `data` itself on some nodes, on others (an assert)
 * `message` with an "Assert Exception:" prefix and `data.extension.assertion_expression`. The permlink
 * may hold spaces when it is malformed.
 */
const MISSING_POST_TEXT = /^(?:Assert Exception:)?Post .+ does not exist$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** hivemind's answer that the post asked for does not exist, or was deleted by its author. */
function isMissingPostAnswer(error: unknown): boolean {
  if (isPostDeletedError(error)) return true;
  if (!(error instanceof JsonRpcApiError) || !isRecord(error.response) || !isRecord(error.response.error)) return false;
  const { code, message, data } = error.response.error;
  if (code !== INVALID_PARAMETERS_CODE) return false;
  const assertion = isRecord(data) && isRecord(data.extension) ? data.extension.assertion_expression : undefined;
  return [data, message, assertion].some((text) => typeof text === 'string' && MISSING_POST_TEXT.test(text));
}

async function readComment(author: string, permlink: string) {
  try {
    return await getReadChain().api.bridge.get_post({ author, permlink, observer: '' });
  } catch (error) {
    if (isMissingPostAnswer(error)) return null;
    throw error;
  }
}

/**
 * `GET /api/comment-metadata?author=<name>&permlink=<permlink>`: the `json_metadata` of a post or
 * comment, read on the server, so through the operator's API nodes only (DR-009) whatever node the
 * browser uses. Answers 400 for an invalid author or permlink, before any read, and 404 for a comment
 * the chain does not have. Never cached, errors included.
 */
export const getCommentMetadata: NextApiHandler<CommentMetadataResponse> = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { author, permlink } = req.query;
  if (typeof author !== 'string' || checkAccountNameFormat(author)) {
    throw new createHttpError.BadRequest('Invalid author');
  }
  if (typeof permlink !== 'string' || permlink.length === 0 || permlink.length > MAX_PERMLINK_LENGTH) {
    throw new createHttpError.BadRequest('Invalid permlink');
  }
  const comment = await readComment(author, permlink);
  if (!comment) throw new createHttpError.NotFound(`Comment ${author}/${permlink} not found`);
  res.json({ jsonMetadata: comment.json_metadata });
};
