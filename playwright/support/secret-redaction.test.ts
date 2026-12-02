import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { REDACTED, listFiles, redactFileData, redactText, secretsFromEnv } from './secret-redaction.ts';
import { readZipEntries, writeZip } from './zip-archive.ts';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** A WIF-shaped dummy key, made up for each run so none is ever committed. */
function dummyWif(): string {
  let wif = '5K';
  while (wif.length < 51) wif += BASE58[crypto.randomInt(BASE58.length)];
  return wif;
}

describe('secretsFromEnv', () => {
  it('takes key and password variables of at least 8 characters, raw and JSON-escaped', () => {
    const secrets = secretsFromEnv({
      CI_TEST_USER_WIF_POSTING: 'posting-key-value',
      DENSER_AUTO_TEST0_WIF: 'auto-test-key-value',
      GUEST4TEST2_SAFE_STORAGE_PASSWORD: 'say "hi" pass',
      SHORT_PASSWORD: 'short',
      CI_TEST_USER: 'denserautotest0',
      SWIFT_VERSION: 'not-a-key-at-all'
    });
    assert.deepEqual(
      [...secrets].sort(),
      ['auto-test-key-value', 'posting-key-value', 'say "hi" pass', 'say \\"hi\\" pass'].sort()
    );
  });
});

describe('redactText', () => {
  it('replaces WIF keys, master passwords and the given secrets', () => {
    const wif = dummyWif();
    const text = `Fill "${wif}" then "P${wif}" and "hunter22 pass"`;
    assert.equal(
      redactText(text, ['hunter22 pass']),
      `Fill "${REDACTED}" then "${REDACTED}" and "${REDACTED}"`
    );
  });

  it('leaves a WIF-length run inside a longer base58 string alone', () => {
    const text = `x${dummyWif()}`;
    assert.equal(redactText(text, []), text);
  });

  it('keeps the text around a non-ASCII secret intact', () => {
    assert.equal(redactText('żółw: hasło-ąę1234 ok', ['hasło-ąę1234']), `żółw: ${REDACTED} ok`);
  });
});

describe('redactFileData', () => {
  it('redacts the entries of a zip archive and keeps the others byte for byte', () => {
    const wif = dummyWif();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, ...Buffer.from(wif)]);
    const archive = writeZip([
      { name: 'trace.trace', data: Buffer.from(`{"value":"${wif}"}`) },
      { name: 'resources/a.png', data: png },
      { name: 'test.trace', data: Buffer.from('nothing to hide') }
    ]);
    const redacted = redactFileData('trace.zip', archive, []);
    assert.ok(redacted);
    const entries = readZipEntries(redacted);
    assert.deepEqual(
      entries.map((entry) => [entry.name, entry.data.toString('latin1')]),
      [
        ['trace.trace', `{"value":"${REDACTED}"}`],
        ['resources/a.png', png.toString('latin1')],
        ['test.trace', 'nothing to hide']
      ]
    );
  });

  it('returns null for a file without secrets', () => {
    assert.equal(redactFileData('error-context.md', Buffer.from('# Page snapshot'), ['hunter22 pass']), null);
  });
});

/** The places under `dir` (files, zip entries, the HTML report's embedded zip) holding one of `needles`. */
async function findCopies(dir: string, needles: string[]): Promise<string[]> {
  const found: string[] = [];
  const scan = (where: string, data: Buffer) => {
    if (where.endsWith('.zip')) {
      for (const entry of readZipEntries(data)) scan(`${where}!${entry.name}`, entry.data);
      return;
    }
    const text = data.toString('latin1');
    if (needles.some((needle) => text.includes(needle))) found.push(where);
    for (const match of text.matchAll(/data:application\/zip;base64,([A-Za-z0-9+/=]+)/g)) {
      scan(`${where}!embedded.zip`, Buffer.from(match[1], 'base64'));
    }
  };
  for (const file of await listFiles(dir)) scan(path.relative(dir, file), await fs.promises.readFile(file));
  return found;
}

describe('artifacts of failed sign-in tests', () => {
  const wif = dummyWif();
  const password = `pw-${crypto.randomBytes(6).toString('hex')}`;
  const blogRequire = createRequire(path.join(import.meta.dirname, '../../apps/blog/package.json'));
  const cli = blogRequire.resolve('@playwright/test/cli');
  const config = path.join(import.meta.dirname, 'secret-redaction-check/playwright.config.ts');
  let root: string;

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-redaction-'));
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function runFailingSignIn(name: string, redacted: boolean): string {
    const dir = path.join(root, name);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SECRET_CHECK_DIR: dir,
      CI_TEST_USER_WIF_POSTING: wif,
      SECRET_CHECK_SAFE_STORAGE_PASSWORD: password
    };
    delete env.CI;
    delete env.SECRET_CHECK_UNREDACTED;
    if (!redacted) env.SECRET_CHECK_UNREDACTED = '1';
    const run = spawnSync(process.execPath, [cli, 'test', '--config', config], {
      cwd: path.dirname(config),
      env,
      encoding: 'utf8',
      timeout: 120 * 1000
    });
    const output = `${run.stdout}\n${run.stderr}`;
    assert.equal(run.status, 1, `the run fails its two tests and nothing else:\n${output}`);
    assert.match(output, /2 failed/);
    assert.ok(!output.includes(wif) && !output.includes(password), 'the console output holds no secret');
    return dir;
  }

  it('without redaction the scan finds the typed key and password', async () => {
    const dir = runFailingSignIn('unredacted', false);
    const copies = await findCopies(dir, [wif, password]);
    assert.ok(copies.some((where) => where.endsWith('error-context.md')), copies.join('\n'));
    assert.ok(copies.some((where) => where.includes('trace.zip!')), copies.join('\n'));
  });

  it('leaves no copy of the key or the password, and keeps the failure diagnosable', async () => {
    const dir = runFailingSignIn('redacted', true);
    assert.deepEqual(await findCopies(dir, [wif, password]), []);

    const files = (await listFiles(dir)).map((file) => path.relative(dir, file));
    const contexts = files.filter((file) => file.endsWith('error-context.md'));
    assert.equal(contexts.length, 2, files.join('\n'));
    for (const context of contexts) {
      const text = fs.readFileSync(path.join(dir, context), 'utf8');
      assert.match(text, /WIF posting private key/, 'the snapshot still shows the dialog');
      assert.ok(text.includes(REDACTED), 'the snapshot shows the key field redacted');
    }
    assert.equal(files.filter((file) => file.endsWith('trace.zip')).length, 2, files.join('\n'));
    assert.ok(files.includes(path.join('playwright-report', 'index.html')), files.join('\n'));
    const blob = files.find((file) => file.startsWith('blob-report') && file.endsWith('.zip'));
    assert.ok(blob, files.join('\n'));
    const events = readZipEntries(fs.readFileSync(path.join(dir, blob))).find(
      (entry) => entry.name === 'report.jsonl'
    );
    assert.ok(
      events?.data.toString('utf8').includes(`"title":"Fill \\"${REDACTED}\\""`),
      'the fill steps are kept with the value redacted'
    );
  });
});
