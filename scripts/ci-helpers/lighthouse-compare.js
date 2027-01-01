/**
 * Per-route comparison of two Lighthouse results of the same route set: a baseline
 * and the current pass, both in the shape the integration and fixture checks write
 * (`routes[].median`). Pure functions; no I/O.
 *
 * A metric regresses when it moves the wrong way by more than its tolerance:
 * max(relative * baseline, absolute). The defaults suit a deterministic pass
 * (recorded data, no network): bytes and request counts are reproducible, so their
 * bounds are tight; LCP and TBT still follow the host's CPU, so theirs are loose.
 * Script bytes take no relative share: rebuilds of one tree serve identical chunks,
 * and passes differ by a few response-header bytes, so 2 KiB is any real change.
 *
 * LCP, TBT and the score are timings: they also follow the host's speed and load. Their
 * tolerance is multiplied by the route's host scale, baseline / current of the median
 * `benchmark-index` (lighthouse-host-budget.js; 1 on a host as fast as the baseline's).
 * TBT is CPU work, so the value expected of it grows by that scale too (`cpuWork`);
 * simulated LCP hardly moves with the host. A timing past its tolerance is an advisory,
 * listed but not failing the comparison, until it is past `failsAt` tolerances: a busy
 * host slows a page more than its benchmark shows. .aidev/README.md, "Reading the
 * comparison", has the recorded passes the factors come from. Every other metric fails
 * at its tolerance, whatever the host.
 */

const { hostSpeedOf } = require('./lighthouse-host-budget');

const DEFAULT_TOLERANCES = {
  'script-transfer-bytes': { relative: 0, absolute: 2048 },
  'image-transfer-bytes': { relative: 0.02, absolute: 2048 },
  'total-transfer-bytes': { relative: 0.02, absolute: 4096 },
  'request-count': { relative: 0, absolute: 2 },
  'largest-contentful-paint': { relative: 0.25, absolute: 500, timing: { failsAt: 1 } },
  'total-blocking-time': { relative: 0.5, absolute: 250, timing: { failsAt: 2, cpuWork: true } },
  'cumulative-layout-shift': { relative: 0, absolute: 0.05 },
  performance: { relative: 0, absolute: 10, lowerIsWorse: true, timing: { failsAt: 1.5 } },
};

/**
 * `limit` is the change for the worse the metric tolerates, `failLimit` the one that
 * fails the comparison; they differ only for a timing. Both are measured from `baseline`.
 */
function compareMetric(baseline, current, { relative, absolute, lowerIsWorse = false, timing }, scale) {
  const delta = current - baseline;
  const worse = lowerIsWorse ? -delta : delta;
  const tolerance = Math.max(relative * Math.abs(baseline), absolute) * (timing ? scale : 1);
  const expectedGrowth = timing?.cpuWork ? baseline * (scale - 1) : 0;
  const limit = expectedGrowth + tolerance;
  const failLimit = expectedGrowth + tolerance * (timing?.failsAt ?? 1);
  return { baseline, current, delta, limit, failLimit, regressed: worse > limit, fails: worse > failLimit };
}

function compareRoute(route, baselineMedian, currentMedian, tolerances) {
  if (!currentMedian?.measuredRuns) {
    return { route, metrics: {}, regressions: [{ route, metric: 'measurement', baseline: baselineMedian.measuredRuns, current: 0 }], advisories: [] };
  }
  const hostSpeed = hostSpeedOf(currentMedian, baselineMedian);
  const benchmark = { baseline: hostSpeed.baselineBenchmark, current: hostSpeed.benchmark, scale: hostSpeed.scale };
  const metrics = {};
  const regressions = [];
  const advisories = [];
  for (const [metric, tolerance] of Object.entries(tolerances)) {
    const before = baselineMedian[metric];
    const after = currentMedian[metric];
    if (typeof before !== 'number' || typeof after !== 'number') continue;
    metrics[metric] = compareMetric(before, after, tolerance, hostSpeed.scale);
    if (!metrics[metric].regressed) continue;
    (metrics[metric].fails ? regressions : advisories).push({ route, metric, ...metrics[metric] });
  }
  return { route, benchmark, metrics, regressions, advisories };
}

/**
 * `{ baseline, status, routes, regressions, advisories, unmatched }`: `status` is
 * `regression` when any route regressed, else `pass`. `advisories` are the
 * timings past their tolerance but not far enough to fail. `unmatched` names the routes only
 * one side measured; a route the baseline has no figures for is not judged.
 */
function compareResults(current, baseline, tolerances = DEFAULT_TOLERANCES) {
  const baselineRoutes = new Map((baseline.routes || []).map((r) => [r.route, r.median]));
  const currentRoutes = new Map((current.routes || []).map((r) => [r.route, r.median]));
  const routes = [];
  for (const [route, currentMedian] of currentRoutes) {
    const baselineMedian = baselineRoutes.get(route);
    if (baselineMedian?.measuredRuns) routes.push(compareRoute(route, baselineMedian, currentMedian, tolerances));
  }
  const unmatched = [...new Set([...baselineRoutes.keys(), ...currentRoutes.keys()])].filter(
    (route) => !baselineRoutes.has(route) || !currentRoutes.has(route)
  );
  const regressions = routes.flatMap((r) => r.regressions);
  return {
    baseline: { revision: baseline.revision, measuredAt: baseline.measuredAt },
    status: regressions.length ? 'regression' : 'pass',
    routes: routes.map(({ regressions: _r, advisories: _a, ...route }) => route),
    regressions,
    advisories: routes.flatMap((r) => r.advisories),
    unmatched,
  };
}

function formatValue(metric, value) {
  if (metric.endsWith('-bytes')) return `${(value / 1024).toFixed(1)} KiB`;
  if (metric === 'cumulative-layout-shift') return value.toFixed(3);
  if (metric === 'performance' || metric === 'request-count') return String(Math.round(value * 10) / 10);
  return `${Math.round(value)} ms`;
}

function routeHeading(route, benchmark) {
  if (typeof benchmark?.baseline !== 'number' || typeof benchmark?.current !== 'number') return `  ${route}`;
  const note = benchmark.scale > 1 ? `, timing tolerances x ${benchmark.scale.toFixed(2)}` : '';
  return `  ${route} (CPU benchmark ${Math.round(benchmark.baseline)} -> ${Math.round(benchmark.current)}${note})`;
}

/** Text lines: one per route and metric, marking each regression (❌) and advisory (⚠️). */
function formatComparison(comparison) {
  const lines = [`Against the baseline of ${comparison.baseline.revision || 'unknown revision'} (${comparison.baseline.measuredAt || 'unknown time'}):`];
  for (const { route, benchmark, metrics } of comparison.routes) {
    lines.push(routeHeading(route, benchmark));
    for (const [metric, m] of Object.entries(metrics)) {
      const sign = m.delta > 0 ? '+' : m.delta < 0 ? '-' : '±';
      const mark = m.fails ? '❌' : m.regressed ? '⚠️' : '  ';
      const failsPast = m.failLimit > m.limit ? `, fails past ${formatValue(metric, m.failLimit)}` : '';
      lines.push(
        `    ${mark} ${metric}: ${formatValue(metric, m.baseline)} -> ${formatValue(metric, m.current)} ` +
          `(${sign}${formatValue(metric, Math.abs(m.delta))}, tolerance ${formatValue(metric, m.limit)}${failsPast})`
      );
    }
  }
  for (const r of comparison.regressions.filter((x) => x.metric === 'measurement')) {
    lines.push(`  ❌ ${r.route}: no successful run (the baseline had ${r.baseline})`);
  }
  if (comparison.unmatched.length) lines.push(`  not compared (measured on one side only): ${comparison.unmatched.join(', ')}`);
  return lines;
}

module.exports = { DEFAULT_TOLERANCES, compareResults, formatComparison };
