import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { prebuiltStandaloneServerCommand, standaloneServerCommand } from './standalone-server.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REACT_ENV_BIN = path.join(REPO, 'apps/blog/node_modules/.bin');

/** Stands in for server.js: prints what it would serve. */
const SERVER_JS = `
const fs = require('node:fs');
const read = (file) => fs.readFileSync(__dirname + '/' + file, 'utf8');
console.log('SERVED ' + JSON.stringify({
  env: read('public/__ENV.js'), icon: read('public/favicon.ico'), chunk: read('.next/static/chunk.js')
}));
`;

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** An app directory whose public/ has the __ENV.js of its last build. */
function scratchApp(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-server-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appRoot = path.join(root, 'apps/blog');
  write(path.join(appRoot, 'public/favicon.ico'), 'icon');
  write(path.join(appRoot, 'public/__ENV.js'), 'built');
  return { root, appRoot };
}

function writeBuild(nextDir: string) {
  write(path.join(nextDir, 'static/chunk.js'), 'chunk');
  write(path.join(nextDir, 'standalone/apps/blog/server.js'), SERVER_JS);
  fs.mkdirSync(path.join(nextDir, 'standalone/apps/blog/.next'), { recursive: true });
}

/** Runs `command` as Playwright's webServer does and returns what its server serves. */
async function serve(command: string, appRoot: string, name: string) {
  const { stdout } = await promisify(execFile)('sh', ['-c', command], {
    cwd: appRoot,
    env: { PATH: `${REACT_ENV_BIN}:${process.env.PATH}`, REACT_APP_NAME: name }
  });
  const served = stdout.split('\n').find((line) => line.startsWith('SERVED '));
  assert.ok(served, stdout);
  return JSON.parse(served.slice('SERVED '.length));
}

function expectedFor(name: string) {
  return { env: `window.__ENV = ${JSON.stringify({ REACT_APP_NAME: name })};`, icon: 'icon', chunk: 'chunk' };
}

test('servers starting at the same time each serve their own complete __ENV.js', async (t) => {
  const { root, appRoot } = scratchApp(t);
  const shards = ['1', '2', '3', '4'].map((name) => ({ name, nextDir: path.join(root, 'builds', name) }));
  for (const { nextDir } of shards) writeBuild(nextDir);

  const served = await Promise.all(
    shards.map(({ name, nextDir }) => serve(standaloneServerCommand('blog', nextDir), appRoot, name))
  );

  assert.deepEqual(
    served,
    shards.map(({ name }) => expectedFor(name))
  );
  // Whatever the timing was: what the servers share is left as it was.
  assert.equal(fs.readFileSync(path.join(appRoot, 'public/__ENV.js'), 'utf8'), 'built');
});

test("the app's own .next is served, again after an earlier run", async (t) => {
  const { appRoot } = scratchApp(t);
  writeBuild(path.join(appRoot, '.next'));
  for (const name of ['first', 'second']) {
    assert.deepEqual(await serve(standaloneServerCommand('blog'), appRoot, name), expectedFor(name));
  }
});

test("an image's app directory is served with the environment of its server", async (t) => {
  const { root, appRoot } = scratchApp(t);
  const nextDir = path.join(root, 'image');
  writeBuild(nextDir);
  const appDir = path.join(nextDir, 'standalone/apps/blog');
  write(path.join(appDir, 'public/favicon.ico'), 'icon');
  write(path.join(appDir, 'public/__ENV.js'), 'image');
  write(path.join(appDir, '.next/static/chunk.js'), 'chunk');
  assert.deepEqual(await serve(prebuiltStandaloneServerCommand(appDir), appRoot, 'ci'), expectedFor('ci'));
});
