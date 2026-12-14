import { apiHandler } from '@smart-signer/lib/api';
import { getPostingMetadata } from '@smart-signer/lib/api-handlers/accounts/posting-metadata';

export default apiHandler({
  GET: getPostingMetadata
});
