import type { NextApiHandler } from 'next';
import type { NaiAsset } from '@hiveio/wax';
import { getDynamicGlobalProperties } from '@transaction/lib/hive-api';

/** What `GET /api/vesting-totals` answers: the two global properties that turn HIVE into VESTS. */
export interface VestingTotalsResponse {
  total_vesting_fund_hive: NaiAsset;
  total_vesting_shares: NaiAsset;
}

/**
 * `GET /api/vesting-totals`: `total_vesting_fund_hive` and `total_vesting_shares` as the chain reports
 * them, read on the server, so through the operator's API nodes only (DR-009) whatever node the
 * browser uses. Never cached: the ratio changes with every block.
 */
export const getVestingTotals: NextApiHandler<VestingTotalsResponse> = async (_req, res) => {
  const { total_vesting_fund_hive, total_vesting_shares } = await getDynamicGlobalProperties();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ total_vesting_fund_hive, total_vesting_shares });
};
