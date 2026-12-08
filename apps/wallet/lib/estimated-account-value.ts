import type { IFeedHistory } from '@hive/common-hiveio-packages/wax';
import { hiveToHbdSatoshis } from '@ui/lib/asset-math';

/**
 * HBD satoshis an account's HIVE and HBD satoshis are worth together, HIVE priced at the feed's
 * market median (base HBD per quote HIVE). `current_median_history` is not used: while the HBD hard
 * limit applies hived raises it to the floor HBD conversions use, above what HIVE trades at.
 */
export function estimatedAccountValueHbdSatoshis(
  hiveSatoshis: bigint,
  hbdSatoshis: bigint,
  feedHistory: Pick<IFeedHistory, 'market_median_history'>
): bigint {
  const { base, quote } = feedHistory.market_median_history;
  return hiveToHbdSatoshis(hiveSatoshis, BigInt(base.amount), BigInt(quote.amount)) + hbdSatoshis;
}
