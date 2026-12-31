// The images' launcher (cluster.mjs) with a stand-in server.js: how many processes
// DENSER_WORKERS gives, restarts and signals. The built blog behind it is
// apps/blog/playwright/tests/fixture/clusterLauncher.spec.ts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { availableCpus } from './cluster.mjs';

const LAUNCHER = path.join(import.meta.dirname, 'cluster.mjs');
const WAIT_MS = 20_000;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'denser-cluster-'));
const launchers = new Set();
after(() => {
  for (const launcher of launchers) launcher.kill('SIGKILL');
  fs.rmSync(tmp, { recursive: true, force: true });
});

// Answers with who it is; stops on a signal as Next's server does.
const SERVER = `
const http = require('node:http');
const server = http.createServer((req, res) => {
  if (req.url === '/crash') process.exit(7);
  res.setHeader('connection', 'close');
  res.end(JSON.stringify({ pid: process.pid, ppid: process.ppid, argv: process.argv.slice(1), execArgv: process.env.NODE_OPTIONS }));
});
server.listen(0, '127.0.0.1', () => console.log('listening ' + server.address().port));
process.on('SIGTERM', () => server.close(() => process.exit(143)));
process.on('SIGINT', () => server.close(() => process.exit(130)));
`;

function appDir({ server = SERVER, envFile } = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, 'app-'));
  fs.writeFileSync(path.join(dir, 'server.js'), server);
  if (envFile !== undefined) fs.writeFileSync(path.join(dir, '.env'), envFile);
  return dir;
}

function launch(app, env = {}) {
  const { DENSER_WORKERS: _workers, DENSER_SERVER_OIDC_ENABLED: _oidc, ...inherited } = process.env;
  const child = spawn(process.execPath, [LAUNCHER, path.join(app, 'server.js')], {
    env: { ...inherited, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  launchers.add(child);
  const launcher = { child, output: '', exited: undefined };
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk) => (launcher.output += chunk));
  }
  launcher.exited = new Promise((resolve) =>
    child.on('close', (code, signal) => {
      launchers.delete(child);
      resolve({ code, signal });
    })
  );
  return launcher;
}

async function until(what, condition) {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}

const matches = (launcher, pattern) => [...launcher.output.matchAll(pattern)];
const startedPids = (launcher) => matches(launcher, /worker started, pid (\d+)/g).map(([, pid]) => Number(pid));
const listening = (launcher, count) =>
  until(`${count} listening servers in:\n${launcher.output}`, () => {
    const ports = matches(launcher, /listening (\d+)/g);
    return ports.length >= count && Number(ports[0][1]);
  });

const get = (port, url = '/') =>
  new Promise((resolve, reject) => {
    http
      .get({ port, path: url, host: '127.0.0.1', agent: false }, (response) => {
        let body = '';
        response.on('data', (chunk) => (body += chunk));
        response.on('end', () => resolve(JSON.parse(body)));
      })
      .on('error', reject);
  });

/** The pids that answer, once `count` have: whichever worker is free first takes a connection, in no fixed turn. */
const servingPids = async (port, count) => {
  const pids = new Set();
  await until(`answers from ${count} processes`, async () => {
    const answers = await Promise.all(Array.from({ length: 4 * count }, () => get(port)));
    for (const { pid } of answers) pids.add(pid);
    return pids.size >= count;
  });
  return [...pids].sort();
};

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('one process', () => {
  const cases = [
    ['unset', {}, undefined],
    ['empty', { DENSER_WORKERS: '' }, undefined],
    ['1', { DENSER_WORKERS: '1' }, undefined],
    ['1 in the environment over 3 in .env', { DENSER_WORKERS: '1' }, 'DENSER_WORKERS=3\n']
  ];
  for (const [name, env, envFile] of cases) {
    test(`DENSER_WORKERS ${name}: server.js runs in the launched process`, async () => {
      const app = appDir({ envFile });
      const launcher = launch(app, env);
      const port = await listening(launcher, 1);
      const answer = await get(port);
      assert.equal(answer.pid, launcher.child.pid);
      assert.deepEqual(answer.argv, [path.join(app, 'server.js')]);
      launcher.child.kill('SIGTERM');
      assert.deepEqual(await launcher.exited, { code: 143, signal: null });
      assert.doesNotMatch(launcher.output, /\[cluster\]/);
    });
  }

  for (const value of ['0', '-2', '1.5', 'many']) {
    test(`DENSER_WORKERS=${value} logs a warning and runs one process`, async () => {
      const launcher = launch(appDir(), { DENSER_WORKERS: value });
      const port = await listening(launcher, 1);
      assert.equal((await get(port)).pid, launcher.child.pid);
      assert.ok(launcher.output.includes(`DENSER_WORKERS="${value}"`), launcher.output);
      launcher.child.kill('SIGKILL');
      await launcher.exited;
    });
  }

  test("server.js's own exit code is the launcher's", async () => {
    const launcher = launch(appDir({ server: 'process.exit(9);' }));
    assert.deepEqual(await launcher.exited, { code: 9, signal: null });
  });
});

describe('several workers', () => {
  const sources = [
    ['the environment', { DENSER_WORKERS: '3' }, undefined],
    ['the .env file', {}, 'OTHER=x\nDENSER_WORKERS="3" # workers\n']
  ];
  for (const [name, env, envFile] of sources) {
    test(`3 from ${name}: three workers share the port and take NODE_OPTIONS`, async () => {
      const nodeOptions = '--max-old-space-size=300';
      const launcher = launch(appDir({ envFile }), { ...env, NODE_OPTIONS: nodeOptions });
      const port = await listening(launcher, 3);
      const pids = startedPids(launcher);
      assert.equal(pids.length, 3);
      assert.deepEqual(await servingPids(port, 3), pids.toSorted());
      const answer = await get(port);
      assert.equal(answer.ppid, launcher.child.pid);
      assert.equal(answer.execArgv, nodeOptions);
      launcher.child.kill('SIGTERM');
      await launcher.exited;
    });
  }

  test('a killed worker and a crashed one are logged and replaced while the others serve', async () => {
    const launcher = launch(appDir(), { DENSER_WORKERS: '3' });
    const port = await listening(launcher, 3);
    const [killed] = startedPids(launcher);
    process.kill(killed, 'SIGKILL');
    await until('the exit line', () => launcher.output.includes(`worker pid ${killed} exited with signal SIGKILL`));
    assert.equal((await servingPids(port, 2)).length, 2);
    await listening(launcher, 4);
    assert.equal((await servingPids(port, 3)).length, 3);

    await assert.rejects(get(port, '/crash'));
    await until('the crash line', () => /worker pid \d+ exited with code 7/.test(launcher.output));
    await listening(launcher, 5);
    launcher.child.kill('SIGTERM');
    await launcher.exited;
  });

  test('a worker that stops responding and is killed leaves no request without an answer', async () => {
    const launcher = launch(appDir(), { DENSER_WORKERS: '3' });
    const port = await listening(launcher, 3);
    const [stuck] = startedPids(launcher);
    process.kill(stuck, 'SIGSTOP');
    let settled = 0;
    let answered = 0;
    const requests = Array.from({ length: 12 }, () =>
      get(port)
        .then(
          () => (answered += 1),
          (error) => assert.equal(error.code, 'ECONNRESET')
        )
        .finally(() => (settled += 1))
    );
    await sleep(500);
    process.kill(stuck, 'SIGKILL');
    await Promise.race([Promise.all(requests), sleep(5_000)]);
    assert.equal(settled, 12, `${12 - settled} of 12 requests still open 5 s after the kill`);
    assert.ok(answered > 0, 'the other workers answer');
    launcher.child.kill('SIGTERM');
    await launcher.exited;
  });

  test('a crash loop waits longer before each restart', async () => {
    const launcher = launch(appDir({ server: 'process.exit(1);' }), { DENSER_WORKERS: '2' });
    await until('second restarts', () => matches(launcher, /starting another in 2 s/g).length === 2);
    assert.equal(matches(launcher, /starting another in 1 s/g).length, 2);
    launcher.child.kill('SIGTERM');
    assert.deepEqual(await launcher.exited, { code: 143, signal: null });
    assert.equal(startedPids(launcher).length, 4, 'a pending restart is dropped on SIGTERM');
  });

  for (const [signal, code] of [
    ['SIGTERM', 143],
    ['SIGINT', 130]
  ]) {
    test(`${signal}, to the workers directly too, ends every process with no restart`, async () => {
      const launcher = launch(appDir(), { DENSER_WORKERS: '3' });
      await listening(launcher, 3);
      const pids = startedPids(launcher);
      launcher.child.kill(signal);
      await until('the forwarding line', () => launcher.output.includes(`${signal}: stopping`));
      for (const pid of pids) if (isAlive(pid)) process.kill(pid, signal);
      assert.deepEqual(await launcher.exited, { code, signal: null });
      assert.deepEqual(pids.filter(isAlive), []);
      assert.equal(startedPids(launcher).length, 3);
      assert.equal(matches(launcher, new RegExp(`exited with code ${code}`, 'g')).length, 3);
      assert.doesNotMatch(launcher.output, /starting another/);
    });
  }

  test('the OIDC provider with several workers logs a warning, and with one none', async () => {
    const envFile = 'DENSER_SERVER_OIDC_ENABLED="yes"\n';
    for (const [workers, isWarned] of [
      ['2', true],
      ['1', false]
    ]) {
      const launcher = launch(appDir({ envFile }), { DENSER_WORKERS: workers });
      await listening(launcher, Number(workers));
      assert.equal(launcher.output.includes('DENSER_SERVER_OIDC_ENABLED=yes with'), isWarned);
      launcher.child.kill('SIGTERM');
      await launcher.exited;
    }
  });
});

describe('auto', () => {
  const cpus = (cpuMax, allowedList = '0-31') => {
    const dir = fs.mkdtempSync(path.join(tmp, 'cgroup-'));
    const cpuMaxFile = path.join(dir, 'cpu.max');
    const statusFile = path.join(dir, 'status');
    if (cpuMax !== undefined) fs.writeFileSync(cpuMaxFile, cpuMax);
    fs.writeFileSync(statusFile, `Name:\tnode\nCpus_allowed:\tff\nCpus_allowed_list:\t${allowedList}\n`);
    return availableCpus({ cpuMaxFile, statusFile });
  };

  test('the CPU quota, rounded up', () => {
    assert.equal(cpus('200000 100000\n'), 2);
    assert.equal(cpus('150000 100000\n'), 2);
    assert.equal(cpus('50000 100000\n'), 1);
  });

  test('no more than the CPUs the container is pinned to', () => {
    assert.equal(cpus('800000 100000\n', '0-2,7'), 4);
    assert.equal(cpus('250000 100000\n', '3'), 1);
  });

  test('without a limit, or without cgroup v2, what Node may use', () => {
    assert.equal(cpus('max 100000\n'), os.availableParallelism());
    assert.equal(cpus(undefined), os.availableParallelism());
  });

  test('DENSER_WORKERS=auto starts that many processes', async () => {
    const expected = availableCpus();
    const launcher = launch(appDir(), { DENSER_WORKERS: 'auto' });
    await listening(launcher, expected);
    assert.equal(startedPids(launcher).length, expected === 1 ? 0 : expected);
    launcher.child.kill('SIGTERM');
    assert.deepEqual(await launcher.exited, { code: 143, signal: null });
  });
});
