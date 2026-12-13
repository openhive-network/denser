import type { NaiAsset } from '@hiveio/wax';
import { createNaiAsset, getNai, getPrecision } from '@ui/lib/asset-constants';
import { decimalToSatoshis, hiveToVestsSatoshis } from '@ui/lib/asset-math';

/**
 * A read of the chain's `total_vesting_fund_hive` and `total_vesting_shares`, as `GET /api/vesting-totals`
 * answers them; checked by `hpToVests` before use.
 */
export type VestingTotalsRead = () => Promise<unknown>;

/** What a power down or a delegation confirmation shows, and what its OK signs: `vests`. */
export interface VestingConfirmation {
  /** The HP the user typed, as a machine decimal (`"10.5"`). */
  hp: string;
  vests: NaiAsset;
}

/** The HP to VESTS conversion could not be confirmed: the totals were not read, or are not usable. */
export class VestingConversionUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super('The vesting totals to convert HP into VESTS could not be read', options);
    this.name = 'VestingConversionUnavailableError';
  }
}

const SATOSHIS = /^\d+$/;

const isAssetOf = (asset: unknown, token: 'HIVE' | 'VESTS'): asset is NaiAsset =>
  typeof asset === 'object' &&
  asset !== null &&
  'amount' in asset &&
  'nai' in asset &&
  'precision' in asset &&
  typeof asset.amount === 'string' &&
  SATOSHIS.test(asset.amount) &&
  asset.nai === getNai(token) &&
  asset.precision === getPrecision(token);

/**
 * The VESTS `hp` (a machine decimal of at most HIVE's three decimals) is worth at `totals`, as the
 * chain converts it (rounded toward zero).
 *
 * @throws {VestingConversionUnavailableError} when `totals` do not hold a HIVE `total_vesting_fund_hive`
 *   above zero and a VESTS `total_vesting_shares`.
 */
export function hpToVests(hp: string, totals: unknown): NaiAsset {
  if (typeof totals !== 'object' || totals === null) throw new VestingConversionUnavailableError();
  const fund = 'total_vesting_fund_hive' in totals ? totals.total_vesting_fund_hive : undefined;
  const shares = 'total_vesting_shares' in totals ? totals.total_vesting_shares : undefined;
  if (!isAssetOf(fund, 'HIVE') || !isAssetOf(shares, 'VESTS') || BigInt(fund.amount) === 0n) {
    throw new VestingConversionUnavailableError();
  }
  const hive = decimalToSatoshis(hp, getPrecision('HIVE'));
  return createNaiAsset('VESTS', hiveToVestsSatoshis(hive, BigInt(fund.amount), BigInt(shares.amount)));
}

/**
 * The confirmation of a power down or a delegation of `hp`: its VESTS converted with the totals of
 * `readTotals` (the wallet's server, which reads only the operator's nodes, DR-009), read anew on
 * every call because the ratio changes with every block.
 *
 * @throws {VestingConversionUnavailableError} when `readTotals` fails or answers unusable totals.
 */
export async function confirmVestingAmount(hp: string, readTotals: VestingTotalsRead): Promise<VestingConfirmation> {
  let totals: unknown;
  try {
    totals = await readTotals();
  } catch (error) {
    throw new VestingConversionUnavailableError({ cause: error });
  }
  return { hp, vests: hpToVests(hp, totals) };
}
