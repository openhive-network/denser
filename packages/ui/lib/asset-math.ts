/**
 * HIVE satoshis that `vests` VESTS satoshis are worth at the given vesting fund and vesting share
 * totals: `vests * totalVestingFundHive / totalVestingShares` in integer math, rounded toward zero,
 * as wax's `vestsToHp` computes it.
 */
export function vestsToHiveSatoshis(
  vests: bigint,
  totalVestingFundHive: bigint,
  totalVestingShares: bigint
): bigint {
  return (vests * totalVestingFundHive) / totalVestingShares;
}

/**
 * VESTS satoshis that `hive` HIVE satoshis are worth at the given vesting fund and vesting share
 * totals: `hive * totalVestingShares / totalVestingFundHive` in integer math, rounded toward zero,
 * as wax's `hpToVests` computes it.
 */
export function hiveToVestsSatoshis(
  hive: bigint,
  totalVestingFundHive: bigint,
  totalVestingShares: bigint
): bigint {
  return (hive * totalVestingShares) / totalVestingFundHive;
}

/**
 * HIVE satoshis that `vests` VESTS satoshis are worth at the given vesting totals, rounded to the
 * nearest satoshi: an amount entered in HIVE and converted to VESTS converts back to what was entered,
 * where `vestsToHiveSatoshis` would round it down.
 */
export function vestsToNearestHiveSatoshis(
  vests: bigint,
  totalVestingFundHive: bigint,
  totalVestingShares: bigint
): bigint {
  return (2n * vests * totalVestingFundHive + totalVestingShares) / (2n * totalVestingShares);
}

/**
 * HBD satoshis that `hive` HIVE satoshis are worth at the price `base` HBD satoshis per `quote`
 * HIVE satoshis (e.g. a feed's `current_median_history`): `hive * base / quote` in integer math,
 * rounded toward zero, as wax's `hiveToHbd` computes it.
 */
export function hiveToHbdSatoshis(hive: bigint, base: bigint, quote: bigint): bigint {
  return (hive * base) / quote;
}

/**
 * Satoshis of a decimal `value` (e.g. `'0.25'`) at the given precision: the integer wax's NaiAsset
 * `amount` carries, so `'0.25'` at precision 3 is `250n`. `value` is parsed as `Number()` parses it
 * and rounded to `precision` decimal places.
 */
export function decimalToSatoshis(value: string, precision: number): bigint {
  return BigInt(Number(value).toFixed(precision).replace('.', ''));
}

/** The satoshi amount and precision of a NaiAsset, as the chain's API returns them. */
interface AssetAmount {
  amount: string;
  precision: number;
}

/**
 * Decimal price of one `quote` unit in `base` units (e.g. HBD per HIVE of a witness feed), each
 * asset read at its own precision, as hive-js `pricePerSteem` computes it: `0` for a zero quote.
 */
export function priceOfQuote(base: AssetAmount, quote: AssetAmount): number {
  const quoteValue = Number(quote.amount) / 10 ** quote.precision;
  if (!quoteValue) return 0;
  return Number(base.amount) / 10 ** base.precision / quoteValue;
}
