// Prints what a blog build made now would be made from, for .aidev/run-blog-build.sh:
//
//   tree=<sha256> env=<sha256>
//
// `tree` covers every file of the checkout by path and content, whether git tracks,
// ignores or has never seen it (.env.local is ignored and read by the build), with the
// submodule's files, the checkout's path (the server chunks carry it) and the install in
// node_modules. Nothing is left out because the build seems not to read it: Tailwind scans
// the .tsx files of both apps, Playwright's included. Only what installs, builds and test
// runs write is left out. `env` covers every variable but the ones that
// name a run and not a build. So an unknown file or variable costs a build, not a wrong reuse.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const OUTPUT_DIRS = new Set([
  '.aidev-artifacts',
  '.git',
  '.next',
  '.turbo',
  'blob-report',
  'node_modules',
  'playwright-report',
  'test-results'
]);

// Rewritten by each app's `prebuild`, `next build` and react-env from files that are hashed.
const GENERATED =
  /^apps\/[^/]+\/(next-env\.d\.ts|public\/(__ENV\.js|auth|smart-signer|locales))$|\.tsbuildinfo$/;

// AIDEV writes its session's settings and hooks here.
const SESSION_DIR = '.claude';

// The store, lockfile and node version of the install (.aidev/pnpm-deps.sh).
const INSTALL_MARKER = 'node_modules/.aidev-pnpm-lock-sha256';

const RUN_VARIABLES =
  /^(_|HOSTNAME|OLDPWD|PWD|SHLVL|TMPDIR|AIDEV_.*|CI_NODE_(INDEX|TOTAL)|DENSER_FIXTURE_.*|DENSER_I18N_CHECKS|PLAYWRIGHT_.*)$/;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function* treeEntries(dir = '') {
  for (const entry of fs.readdirSync(dir || '.', { withFileTypes: true })) {
    const file = path.posix.join(dir, entry.name);
    if (OUTPUT_DIRS.has(entry.name) || GENERATED.test(file) || file === SESSION_DIR) continue;
    if (entry.isDirectory()) yield* treeEntries(file);
    else if (entry.isSymbolicLink()) yield [file, 'link', fs.readlinkSync(file)];
    else if (entry.isFile()) yield [file, 'file', sha256(fs.readFileSync(file))];
  }
}

const byName = ([a], [b]) => (a < b ? -1 : 1);

const tree = [
  ['checkout', process.cwd()],
  ['node', process.version],
  ['install', fs.readFileSync(INSTALL_MARKER, 'utf8')],
  ...[...treeEntries()].sort(byName)
];
const env = Object.entries(process.env)
  .filter(([name]) => !RUN_VARIABLES.test(name))
  .sort(byName);

console.log(`tree=${sha256(JSON.stringify(tree))} env=${sha256(JSON.stringify(env))}`);
