import { apiHandler } from '@smart-signer/lib/api';
import { getMemoKey } from '@smart-signer/lib/api-handlers/accounts/memo-key';

export default apiHandler({
  GET: getMemoKey
});
