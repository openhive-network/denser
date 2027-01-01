// The heap check's decision (heap-check.mjs), apart from the requests it is read with.

const METRICS = [
  {
    key: 'heapUsed_mb',
    bound: 'maxGrowthMb',
    describe: (growths, bound) => `heapUsed grew ${growths.map((mb) => `${mb.toFixed(1)} MB`).join(', then ')} (bound ${bound} MB)`
  },
  {
    key: 'activeTimeouts',
    bound: 'maxTimerGrowth',
    describe: (growths, bound) => `pending Timeouts grew by ${growths.join(', then ')} (bound ${bound})`
  }
];

/** How much `key` grew from each reading to the next. */
export function growthsOf(key, readings) {
  return readings.slice(1).map((reading, index) => reading[key] - readings[index][key]);
}

/**
 * A message for each metric that grew by more than its bound between every two
 * consecutive readings of /blog/api/debug/mem, taken after equal numbers of renders.
 * One pair of readings only makes a metric suspect, as its first reading can be low by
 * chance; a metric still named after another reading keeps growing with the renders.
 */
export function unboundedGrowth(readings, bounds) {
  if (readings.length < 2) throw new RangeError('growth needs at least two readings');
  return METRICS.flatMap(({ key, bound, describe }) => {
    const growths = growthsOf(key, readings);
    return growths.every((growth) => growth > bounds[bound]) ? [describe(growths, bounds[bound])] : [];
  });
}
