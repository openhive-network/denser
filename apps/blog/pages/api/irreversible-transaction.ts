import { apiHandler } from '@smart-signer/lib/api';
import { getIrreversibleTransaction } from '@smart-signer/lib/api-handlers/chain/irreversible-transaction';

export default apiHandler({
  GET: getIrreversibleTransaction
});
