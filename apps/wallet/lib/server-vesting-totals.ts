import { fetchJson } from '@smart-signer/lib/fetch-json';
import type { VestingTotalsResponse } from '@smart-signer/lib/api-handlers/chain/vesting-totals';
import { appApiPath } from '@ui/lib/app-api-path';
import type { VestingTotalsRead } from '@/wallet/lib/vesting-conversion';

/** The vesting totals as the wallet's server reads them (`GET /api/vesting-totals`). */
export const readServerVestingTotals: VestingTotalsRead = () =>
  fetchJson<Partial<VestingTotalsResponse> | null>(appApiPath('/api/vesting-totals'), { cache: 'no-store' });
