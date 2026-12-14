import { apiHandler } from '@smart-signer/lib/api';
import { getCommentMetadata } from '@smart-signer/lib/api-handlers/posts/comment-metadata';

export default apiHandler({
  GET: getCommentMetadata
});
