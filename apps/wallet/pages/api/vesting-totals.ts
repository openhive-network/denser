import { apiHandler } from '@smart-signer/lib/api';
import { getVestingTotals } from '@smart-signer/lib/api-handlers/chain/vesting-totals';

export default apiHandler({
  GET: getVestingTotals
});
