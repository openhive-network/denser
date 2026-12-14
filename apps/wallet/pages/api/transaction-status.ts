import { apiHandler } from '@smart-signer/lib/api';
import { getTransactionStatus } from '@smart-signer/lib/api-handlers/chain/transaction-status';

export default apiHandler({
  GET: getTransactionStatus
});
