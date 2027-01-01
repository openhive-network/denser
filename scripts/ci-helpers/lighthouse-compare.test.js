const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compareResults, formatComparison } = require('./lighthouse-compare');

function result(routes, extra = {}) {
  return {
    revision: 'base',
    measuredAt: '2026-10-06T00:00:00.000Z',
    routes: Object.entries(routes).map(([route, median]) => ({ route, median: { measuredRuns: 3, ...median } })),
    ...extra,
  };
}

const TRENDING = {
  performance: 60,
  'largest-contentful-paint': 3000,
  'total-blocking-time': 400,
  'cumulative-layout-shift': 0.01,
  'script-transfer-bytes': 700000,
  'image-transfer-bytes': 300000,
  'total-transfer-bytes': 1200000,
  'request-count': 60,
};

test('an identical pass compares clean, metric by metric', () => {
  const comparison = compareResults(result({ '/blog/trending': TRENDING }), result({ '/blog/trending': TRENDING }));
  assert.equal(comparison.status, 'pass');
  assert.deepEqual(comparison.regressions, []);
  assert.deepEqual(comparison.baseline, { revision: 'base', measuredAt: '2026-10-06T00:00:00.000Z' });
  const js = comparison.routes[0].metrics['script-transfer-bytes'];
  assert.deepEqual(js, { baseline: 700000, current: 700000, delta: 0, limit: 2048, failLimit: 2048, regressed: false, fails: false });
});

test('100 KB more eager JavaScript on /trending is a regression; CPU-noise-sized LCP and TBT moves are not', () => {
  const current = result({
    '/blog/trending': {
      ...TRENDING,
      'script-transfer-bytes': TRENDING['script-transfer-bytes'] + 100 * 1024,
      'total-transfer-bytes': TRENDING['total-transfer-bytes'] + 100 * 1024,
      'largest-contentful-paint': 3600,
      'total-blocking-time': 590,
    },
  });
  const comparison = compareResults(current, result({ '/blog/trending': TRENDING }));
  assert.equal(comparison.status, 'regression');
  assert.deepEqual(
    comparison.regressions.map((r) => r.metric),
    ['script-transfer-bytes', 'total-transfer-bytes']
  );
  assert.equal(comparison.regressions[0].delta, 102400);
});

test('bytes within 2% and a request more are within tolerance; three requests more are not', () => {
  const within = compareResults(
    result({ '/blog/trending': { ...TRENDING, 'image-transfer-bytes': 305000, 'request-count': 61 } }),
    result({ '/blog/trending': TRENDING })
  );
  assert.equal(within.status, 'pass');
  const beyond = compareResults(result({ '/blog/trending': { ...TRENDING, 'request-count': 63 } }), result({ '/blog/trending': TRENDING }));
  assert.deepEqual(beyond.regressions.map((r) => [r.metric, r.delta]), [['request-count', 3]]);
});

test('script bytes hold to 2 KiB whatever the route size: header noise passes, a 12 KB chunk change does not', () => {
  const noise = compareResults(
    result({ '/blog/trending': { ...TRENDING, 'script-transfer-bytes': TRENDING['script-transfer-bytes'] + 28 } }),
    result({ '/blog/trending': TRENDING })
  );
  assert.equal(noise.status, 'pass');
  const chunk = compareResults(
    result({ '/blog/trending': { ...TRENDING, 'script-transfer-bytes': TRENDING['script-transfer-bytes'] + 11791 } }),
    result({ '/blog/trending': TRENDING })
  );
  assert.deepEqual(chunk.regressions.map((r) => [r.metric, r.delta, r.limit]), [['script-transfer-bytes', 11791, 2048]]);
});

// The route of the pass that raised the false failure, and its baseline.
const HF25 = '/blog/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit';
const HF25_BASELINE = { ...TRENDING, 'total-blocking-time': 573, 'benchmark-index': 4950 };

function compareHf25(current) {
  return compareResults(result({ [HF25]: { ...HF25_BASELINE, ...current } }), result({ [HF25]: HF25_BASELINE }));
}
const metricsOf = (entries) => entries.map((entry) => entry.metric);

test('a performance score past 10 points down is an advisory, past 15 a regression; a rise is neither', () => {
  const advisory = compareHf25({ performance: 47 });
  assert.equal(advisory.status, 'pass');
  assert.deepEqual(metricsOf(advisory.advisories), ['performance']);
  const drop = compareHf25({ performance: 44 });
  assert.equal(drop.status, 'regression');
  assert.deepEqual(metricsOf(drop.regressions), ['performance']);
  const rise = compareHf25({ performance: 90 });
  assert.deepEqual([rise.status, rise.advisories], ['pass', []]);
});

test('blocking time a busy host adds while its benchmark falls 11% does not fail the comparison', () => {
  const comparison = compareHf25({ 'total-blocking-time': 880, 'benchmark-index': 4407 });
  assert.equal(comparison.status, 'pass');
  assert.deepEqual(comparison.regressions, []);
});

test('on a host as fast as the baseline, blocking time fails past twice its tolerance and is an advisory before', () => {
  const advisory = compareHf25({ 'total-blocking-time': 573 + 500 });
  assert.equal(advisory.status, 'pass');
  assert.deepEqual(metricsOf(advisory.advisories), ['total-blocking-time']);
  assert.ok(formatComparison(advisory).some((line) => /⚠️ total-blocking-time: .*tolerance 287 ms, fails past 573 ms/.test(line)));
  const failing = compareHf25({ 'total-blocking-time': 573 + 600 });
  assert.equal(failing.status, 'regression');
  assert.deepEqual(metricsOf(failing.regressions), ['total-blocking-time']);
  assert.deepEqual(failing.advisories, []);
});

test('on a host at half the baseline speed, blocking time may double and a large regression still fails', () => {
  const halfSpeed = { 'benchmark-index': 2475 };
  const doubled = compareHf25({ ...halfSpeed, 'total-blocking-time': 1700 });
  assert.deepEqual([doubled.status, doubled.advisories], ['pass', []]);
  assert.ok(formatComparison(doubled).some((line) => /CPU benchmark 4950 -> 2475, timing tolerances x 2\.00/.test(line)));
  const failing = compareHf25({ ...halfSpeed, 'total-blocking-time': 2400 });
  assert.deepEqual(metricsOf(failing.regressions), ['total-blocking-time']);
});

test('LCP fails at its tolerance, scaled with the host but not with its expected value', () => {
  assert.deepEqual(metricsOf(compareHf25({ 'largest-contentful-paint': 3800 }).regressions), ['largest-contentful-paint']);
  const halfSpeed = { 'benchmark-index': 2475 };
  assert.equal(compareHf25({ ...halfSpeed, 'largest-contentful-paint': 4400 }).status, 'pass');
  assert.deepEqual(metricsOf(compareHf25({ ...halfSpeed, 'largest-contentful-paint': 4600 }).regressions), ['largest-contentful-paint']);
});

test('bytes, requests and CLS fail at their written tolerance on a slow host', () => {
  const comparison = compareHf25({
    'benchmark-index': 2475,
    'script-transfer-bytes': TRENDING['script-transfer-bytes'] + 2049,
    'image-transfer-bytes': TRENDING['image-transfer-bytes'] + 6001,
    'request-count': TRENDING['request-count'] + 3,
    'cumulative-layout-shift': 0.07,
  });
  assert.deepEqual(metricsOf(comparison.regressions), ['script-transfer-bytes', 'image-transfer-bytes', 'request-count', 'cumulative-layout-shift']);
});

test('without a benchmark on both sides the timing tolerances are not scaled', () => {
  const comparison = compareHf25({ 'benchmark-index': undefined, 'total-blocking-time': 573 + 600 });
  assert.deepEqual(metricsOf(comparison.regressions), ['total-blocking-time']);
});

test('a route that measured nothing regresses; routes measured on one side only are listed, not judged', () => {
  const current = result({ '/blog/trending': { measuredRuns: 0 }, '/blog/new': TRENDING });
  current.routes[0].median = { measuredRuns: 0, errors: ['NO_FCP'] };
  const comparison = compareResults(current, result({ '/blog/trending': TRENDING, '/wallet/@gtg/transfers': TRENDING }));
  assert.equal(comparison.status, 'regression');
  assert.deepEqual(comparison.regressions, [{ route: '/blog/trending', metric: 'measurement', baseline: 3, current: 0 }]);
  assert.deepEqual(comparison.unmatched.sort(), ['/blog/new', '/wallet/@gtg/transfers']);
});

test('formatComparison marks each regressed metric', () => {
  const current = result({ '/blog/trending': { ...TRENDING, 'script-transfer-bytes': 802400 } });
  const lines = formatComparison(compareResults(current, result({ '/blog/trending': TRENDING })));
  assert.match(lines[0], /baseline of base/);
  assert.ok(lines.some((line) => /❌ script-transfer-bytes: 683\.6 KiB -> 783\.6 KiB \(\+100\.0 KiB, tolerance 2\.0 KiB\)/.test(line)));
  assert.ok(lines.some((line) => /^ +largest-contentful-paint: 3000 ms -> 3000 ms \(±0 ms, tolerance 750 ms\)$/.test(line)));
});
