// The heap check: its decision on given readings (heap-growth.mjs), and the whole
// script against a server whose pending timers the test controls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { unboundedGrowth } from './heap-growth.mjs';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'heap-check.mjs');
const BOUNDS = { maxGrowthMb: 50, maxTimerGrowth: 50 };
const HOUR_MS = 3_600_000;

const timers = (...counts) => counts.map((activeTimeouts) => ({ heapUsed_mb: 100, activeTimeouts }));
const heaps = (...sizes) => sizes.map((heapUsed_mb) => ({ heapUsed_mb, activeTimeouts: 170 }));

test('a low first timer count is suspect, and cleared by a stable third one', () => {
  assert.equal(unboundedGrowth(timers(82, 171), BOUNDS).length, 1);
  assert.deepEqual(unboundedGrowth(timers(82, 171, 175), BOUNDS), []);
});

test('a timer kept per render is named with each growth', () => {
  assert.deepEqual(unboundedGrowth(timers(82, 1082, 2082), BOUNDS), [
    'pending Timeouts grew by 1000, then 1000 (bound 50)'
  ]);
});

test('heapUsed is judged as the timers are', () => {
  assert.deepEqual(unboundedGrowth(heaps(100, 160, 165), BOUNDS), []);
  assert.deepEqual(unboundedGrowth(heaps(100, 160, 220.5), BOUNDS), [
    'heapUsed grew 60.0 MB, then 60.5 MB (bound 50 MB)'
  ]);
});

test('growth of exactly the bound is allowed', () => {
  assert.deepEqual(unboundedGrowth(timers(100, 150), BOUNDS), []);
});

test('two metrics that each grew once do not add up to a leak', () => {
  const readings = [
    { heapUsed_mb: 100, activeTimeouts: 82 },
    { heapUsed_mb: 110, activeTimeouts: 171 },
    { heapUsed_mb: 170, activeTimeouts: 175 }
  ];
  assert.deepEqual(unboundedGrowth(readings, BOUNDS), []);
});

/** Runs heap-check.mjs with its default counts against a server that calls `onRender`
 * for each page and reports `pendingTimers(renders)`. */
async function runCheck({ onRender = () => {}, pendingTimers }) {
  let renders = 0;
  const server = http.createServer((request, response) => {
    if (request.url === '/blog/api/debug/mem') {
      response.end(JSON.stringify({ heapUsed_mb: 100, activeTimeouts: pendingTimers(renders) }));
      return;
    }
    renders++;
    onRender();
    response.end('page');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const child = spawn(process.execPath, [script, '--origin', `http://127.0.0.1:${server.address().port}`]);
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
    const status = await new Promise((resolve, reject) => child.once('error', reject).once('close', resolve));
    return { status, renders, lines: output.trimEnd().split('\n') };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('a healthy server is rendered 1300 times and passes', async () => {
  const { status, renders, lines } = await runCheck({ pendingTimers: () => 170 });
  assert.equal(status, 0, lines.join('\n'));
  assert.equal(renders, 1300);
});

test('a low first count is rendered again, and passes with every reading in the log', async () => {
  const counts = new Map([[300, 82], [1300, 171], [2300, 175]]);
  const { status, renders, lines } = await runCheck({ pendingTimers: (count) => counts.get(count) });
  assert.equal(status, 0, lines.join('\n'));
  assert.equal(renders, 2300);
  for (const count of counts.values()) {
    assert.ok(lines.some((line) => line.includes(`"activeTimeouts":${count}`)), `no reading of ${count}`);
  }
});

test('a server that keeps a timer per render fails, with the reason on the last line', async () => {
  const kept = [];
  try {
    const { status, renders, lines } = await runCheck({
      onRender: () => kept.push(setTimeout(() => {}, HOUR_MS)),
      pendingTimers: () => process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length
    });
    assert.equal(status, 1, lines.join('\n'));
    assert.equal(renders, 2300);
    assert.match(lines.at(-1), /^The blog server retains its renders: pending Timeouts grew by \d+, then \d+ \(bound 50\)$/);
  } finally {
    kept.forEach(clearTimeout);
  }
});
