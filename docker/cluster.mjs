// The blog and wallet images' command: runs Next's standalone server in one process, or
// in several that share its port.
//
//   node cluster.mjs <path of the app's server.js>
//
// DENSER_WORKERS, from the environment or else from the .env file beside server.js:
//   unset, empty or 1   server.js runs in this process; there is no primary
//   N > 1               this process is a node:cluster primary of N workers running server.js
//   auto                N = the CPUs this container may use (availableCpus)
// Anything else logs a warning and runs one process.
import cluster from 'node:cluster';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const RESTART_DELAY_MIN_MS = 1_000;
const RESTART_DELAY_MAX_MS = 30_000;
/** A worker that ran this long was healthy: its exit starts the restart delay over. */
const HEALTHY_UPTIME_MS = 60_000;
/** A process ended by signal n exits with this plus n, as Next's server does. */
const SIGNAL_EXIT_BASE = 128;

const log = (message) => console.log(`[cluster] ${message}`);
const warn = (message) => console.warn(`[cluster] ${message}`);

const readIfPresent = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
};

/** The CPUs a cgroup v2 `cpu.max` text ("<quota or max> <period>") allows; undefined without a limit. */
const cpuQuota = (cpuMax) => {
  const [quota, period] = (cpuMax ?? '').trim().split(/\s+/).map(Number);
  return quota > 0 && period > 0 ? quota / period : undefined;
};

/** The number of CPUs in the Cpus_allowed_list ("0-2,5") of a /proc/<pid>/status text. */
const allowedCpus = (status) => {
  const list = status?.match(/^Cpus_allowed_list:\s*(\S+)$/m)?.[1];
  if (!list) return Infinity;
  return list.split(',').reduce((count, range) => {
    const [first, last = first] = range.split('-').map(Number);
    return count + last - first + 1;
  }, 0);
};

/**
 * The CPUs this container may use, at least 1: its cgroup v2 CPU quota rounded up, but no more
 * than the CPUs it is pinned to; without a quota, os.availableParallelism(). With one, that
 * function is no use: it rounds the quota down.
 */
export function availableCpus({
  cpuMaxFile = '/sys/fs/cgroup/cpu.max',
  statusFile = '/proc/self/status'
} = {}) {
  const quota = cpuQuota(readIfPresent(cpuMaxFile));
  if (quota === undefined) return os.availableParallelism();
  return Math.min(Math.ceil(quota), allowedCpus(readIfPresent(statusFile)));
}

/** The settings of server.js's .env file, which Next reads only once the server starts. */
const readEnvFile = (serverJs) => {
  const file = path.join(path.dirname(serverJs), '.env');
  try {
    return parseEnv(readIfPresent(file) ?? '');
  } catch (error) {
    // Next starts without a .env file it cannot read, too
    warn(`cannot read ${file} (${error.message}): using the environment only`);
    return {};
  }
};

const workerCount = (setting) => {
  const value = setting?.trim() ?? '';
  if (value === '') return 1;
  if (value === 'auto') return availableCpus();
  const count = /^\d+$/.test(value) ? Number(value) : 0;
  if (Number.isSafeInteger(count) && count >= 1) return count;
  warn(`DENSER_WORKERS=${JSON.stringify(value)} is neither a number of at least 1 nor "auto": running one process`);
  return 1;
};

function runPrimary(serverJs, count) {
  // Not cluster.workers: a worker may leave that only after its exit event
  const workers = new Set();
  const restartTimers = new Set();
  let stopSignal;

  const exitIfStopped = () => {
    if (stopSignal && workers.size === 0) process.exit(SIGNAL_EXIT_BASE + os.constants.signals[stopSignal]);
  };

  /** Starts a worker in place of one, if any, that ended after `quickExits` short-lived ones in a row. */
  const startWorker = (quickExits = 0) => {
    const startedAt = Date.now();
    const worker = cluster.fork();
    const { pid } = worker.process;
    workers.add(worker);

    const replace = (exit) => {
      workers.delete(worker);
      if (stopSignal) {
        log(exit);
        exitIfStopped();
        return;
      }
      const priorQuickExits = Date.now() - startedAt < HEALTHY_UPTIME_MS ? quickExits : 0;
      const delay = Math.min(RESTART_DELAY_MIN_MS * 2 ** priorQuickExits, RESTART_DELAY_MAX_MS);
      warn(`${exit}, starting another in ${delay / 1_000} s`);
      const timer = setTimeout(() => {
        restartTimers.delete(timer);
        startWorker(priorQuickExits + 1);
      }, delay);
      restartTimers.add(timer);
    };

    worker.on('error', (error) => {
      // Without a pid the process could not be started, and no exit event follows. With one, a
      // message could not reach a worker that has just died: its exit event does the rest.
      if (pid === undefined) replace(`worker not started (${error.message})`);
      else warn(`worker pid ${pid}: ${error.message}`);
    });
    if (pid === undefined) return;
    log(`worker started, pid ${pid}`);
    worker.on('exit', (code, signal) =>
      replace(`worker pid ${pid} exited with ${signal ? `signal ${signal}` : `code ${code}`}`)
    );
  };

  const stop = (signal) => {
    if (!stopSignal) {
      stopSignal = signal;
      log(`${signal}: stopping the workers`);
      restartTimers.forEach(clearTimeout);
    }
    for (const worker of workers) worker.process.kill(signal);
    exitIfStopped();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  // The workers accept from the kernel's queue of the one shared socket. Under Node's default,
  // round-robin, the primary accepts and hands connections over, and never closes one whose worker
  // dies before taking it: its client would wait for its own timeout.
  cluster.schedulingPolicy = cluster.SCHED_NONE;
  cluster.setupPrimary({ exec: serverJs, args: [] });
  log(`primary pid ${process.pid}: starting ${count} workers`);
  for (let i = 0; i < count; i++) startWorker();
}

async function main() {
  if (!process.argv[2]) {
    console.error("usage: node cluster.mjs <path of the app's server.js>");
    process.exit(2);
  }
  const serverJs = path.resolve(process.argv[2]);
  // The environment wins over the file, as in Next
  const env = { ...readEnvFile(serverJs), ...process.env };
  const count = workerCount(env.DENSER_WORKERS);
  if (count === 1) {
    process.argv.splice(1, 2, serverJs);
    await import(pathToFileURL(serverJs).href);
    return;
  }
  if (env.DENSER_SERVER_OIDC_ENABLED === 'yes') {
    warn(
      `DENSER_SERVER_OIDC_ENABLED=yes with ${count} workers: the OIDC provider keeps its sign-ins in one ` +
        "worker's memory, so a sign-in through /oidc can fail. A site with DENSER_SERVER_OIDC_CLIENTS needs DENSER_WORKERS=1"
    );
  }
  runPrimary(serverJs, count);
}

if (import.meta.main) await main();
