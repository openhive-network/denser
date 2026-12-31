import fs from 'fs';
import type { APIRequestContext } from '@playwright/test';
import { test, expect, isRecordMode } from '../support/fixture-proxy-test';
import { startBlogServer, type IBlogServer } from '../support/apiSetsNodes';

/**
 * The built blog behind the images' launcher (docker/cluster.mjs) with DENSER_WORKERS=3. The
 * launcher's own cases (one process, bad values, back-off) are docker/cluster.test.mjs.
 *
 *   CLUSTER-01 – three worker processes answer pages and /api/health on one port; a killed one is
 *                replaced while the others answer; SIGTERM ends them all with a server's exit code
 *
 * Replay-only: it reads the `liteOff` recording's post, with lite accounts off.
 */

test.use({ fixtureTestName: 'liteOff' });
test.skip(isRecordMode, 'liteOff is built from other recordings, not recorded');

const POST_PATH = '/hive-160391/@gtg/hive-hardfork-25-jump-starter-kit/';
const WORKERS = 3;
/** Enough for the round-robin to come by every worker more than once. */
const REQUESTS = 4 * WORKERS;
const SIGTERM_EXIT_CODE = 143;

const childPids = (pid: number): string[] =>
  fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf-8').split(' ').filter(Boolean).sort();

/** The pids that answered REQUESTS requests for `url`, each on its own connection and answered 200. */
const answeringPids = async (request: APIRequestContext, url: string): Promise<string[]> => {
  const pids = new Set<string>();
  for (let i = 0; i < REQUESTS; i++) {
    const response = await request.get(url, { headers: { connection: 'close' } });
    expect(response.status()).toBe(200);
    pids.add(response.headers()['x-server-pid']);
  }
  return [...pids].sort();
};

let server: IBlogServer | undefined;

test.afterAll(async () => {
  await server?.close();
});

test('CLUSTER-01: three workers share the port, a killed one is replaced and SIGTERM ends them all', async ({
  request,
  clusterServer,
  clusterBaseURL
}) => {
  if (!clusterServer || !clusterBaseURL) return test.skip(true, 'no blog server can be started here');
  server = await startBlogServer(clusterServer);
  const { pid } = server;
  if (pid === undefined) throw new Error('the launcher has no pid');
  const healthUrl = `${clusterBaseURL}/api/health`;

  const workers = childPids(pid);
  expect(workers).toHaveLength(WORKERS);
  await expect.poll(() => answeringPids(request, healthUrl)).toEqual(workers);
  expect(await answeringPids(request, `${clusterBaseURL}${POST_PATH}`)).toEqual(workers);

  const [killed, ...others] = workers;
  process.kill(Number(killed), 'SIGKILL');
  await expect.poll(() => childPids(pid)).toEqual(others);
  expect(await answeringPids(request, healthUrl)).toEqual(others);
  await expect.poll(() => answeringPids(request, healthUrl), { timeout: 30_000 }).toHaveLength(WORKERS);
  const replaced = childPids(pid);
  expect(replaced).toHaveLength(WORKERS);
  expect(replaced).not.toContain(killed);

  expect(await server.close()).toBe(SIGTERM_EXIT_CODE);
  expect(replaced.filter((worker) => fs.existsSync(`/proc/${worker}`))).toEqual([]);
});
