/**
 * Redacts, in place, every file under the directories it is given with the
 * reporter's rules (secret-redaction.ts): WIF-shaped keys, master passwords and
 * the values of the environment's `*_WIF_*` and `*PASSWORD*` variables.
 *
 * For a CI job's after_script, which runs even when the job timed out or was
 * cancelled and the Playwright run never reached its reporters' onEnd:
 *
 *   node playwright/support/redact-artifacts.ts apps/blog/test-results apps/blog/blob-report
 *
 * A directory that does not exist is skipped.
 */
import { listFiles, redactFileOrRemove, secretsFromEnv } from './secret-redaction.ts';

const dirs = process.argv.slice(2);
if (!dirs.length) {
  process.stderr.write('usage: node redact-artifacts.ts <dir>...\n');
  process.exit(2);
}
const secrets = secretsFromEnv(process.env);
let count = 0;
for (const dir of dirs) {
  for (const file of listFiles(dir)) {
    redactFileOrRemove(file, secrets);
    count += 1;
  }
}
process.stdout.write(`secret-redaction: checked ${count} files under ${dirs.join(', ')}\n`);
