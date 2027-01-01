#!/usr/bin/env node
// The blog server's retained memory per render, for the deterministic Lighthouse pass
// (.aidev/run-lighthouse-fixture.sh): server renders must not stay reachable after
// their response.
//
//   node heap-check.mjs --origin http://127.0.0.1:3000 [--recording <_lighthouse.json>]
//                       [--warmup 300] [--requests 1000]
//                       [--concurrency 16] [--max-growth-mb 50] [--max-timer-growth 50]
//
// The blog server runs with --expose-gc and DENSER_DEBUG_MEM=true, so
// /blog/api/debug/mem forces a full GC and reports process.memoryUsage() and the
// pending Timeouts. The blog routes of the Lighthouse set (those --recording covers,
// lighthouse-fixture-routes.js) are rendered --warmup
// times, memory is read, they are rendered --requests more times, memory is read
// again. When heapUsed or the pending Timeouts grew past the bounds, the routes are
// rendered --requests times once more, and the check fails only when the same metric
// grew past its bound again (heap-growth.mjs): anything a render leaves reachable (a
// request-scoped timer keeps the whole request alive until it fires) grows both with
// every request, while a first reading that was low by chance is followed by a stable one.
// The last line of the output is the verdict, which the suite reports.
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { growthsOf, unboundedGrowth } from './heap-growth.mjs';

const require = createRequire(import.meta.url);
const GC_PASSES = 3;

const { values } = parseArgs({
  options: {
    origin: { type: 'string' },
    recording: { type: 'string' },
    warmup: { type: 'string', default: '300' },
    requests: { type: 'string', default: '1000' },
    concurrency: { type: 'string', default: '16' },
    'max-growth-mb': { type: 'string', default: '50' },
    'max-timer-growth': { type: 'string', default: '50' }
  }
});
if (!values.origin) {
  console.error('--origin is required');
  process.exit(64);
}

const { fixtureRoutes } = require('../../scripts/ci-helpers/lighthouse-fixture-routes.js');
const routes = fixtureRoutes(values.recording)
  .routes.map(([route]) => route)
  .filter((route) => route.startsWith('/blog/'));

async function render(route) {
  const response = await fetch(values.origin + route, { redirect: 'manual' });
  await response.arrayBuffer();
  if (response.status >= 500) throw new Error(`${route}: HTTP ${response.status}`);
}

async function renderMany(count) {
  let next = 0;
  const worker = async () => {
    while (next < count) await render(routes[next++ % routes.length]);
  };
  await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
}

async function memoryAfterGc() {
  let memory;
  for (let pass = 0; pass < GC_PASSES; pass++) {
    const response = await fetch(`${values.origin}/blog/api/debug/mem`);
    if (!response.ok) throw new Error(`/blog/api/debug/mem: HTTP ${response.status} (DENSER_DEBUG_MEM unset?)`);
    memory = await response.json();
  }
  return memory;
}

const bounds = {
  maxGrowthMb: Number(values['max-growth-mb']),
  maxTimerGrowth: Number(values['max-timer-growth'])
};
const readings = [];

async function renderAndRead(count, label) {
  await renderMany(count);
  const reading = await memoryAfterGc();
  readings.push(reading);
  console.log(`after ${count} ${label} renders: ${JSON.stringify(reading)}`);
}

async function measureGrowth() {
  await renderAndRead(Number(values.requests), 'more');
  const heapGrowthMb = growthsOf('heapUsed_mb', readings).at(-1);
  const timerGrowth = growthsOf('activeTimeouts', readings).at(-1);
  console.log(`heapUsed growth: ${heapGrowthMb.toFixed(1)} MB, pending Timeouts growth: ${timerGrowth}`);
  return unboundedGrowth(readings, bounds);
}

console.log(`routes: ${routes.join(' ')}`);
await renderAndRead(Number(values.warmup), 'warm-up');
let failures = await measureGrowth();
if (failures.length) {
  console.log(`past a bound, rendering again to see whether it continues: ${failures.join('; ')}`);
  failures = await measureGrowth();
}
if (failures.length) {
  console.error(`The blog server retains its renders: ${failures.join('; ')}`);
  process.exit(1);
}
console.log('within bounds');
