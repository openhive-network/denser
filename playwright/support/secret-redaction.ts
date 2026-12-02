/**
 * Finds the keys and passwords a test may type in text and in the files a run
 * leaves behind, and replaces them.
 *
 * Text is matched as latin1 so that a file's bytes survive the round trip
 * whatever its encoding; each secret is matched by its UTF-8 bytes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { UnsupportedZipError, readZipEntries, writeZip } from './zip-archive.ts';

export const REDACTED = '[redacted]';

const BASE58 = '1-9A-HJ-NP-Za-km-z';
/** A WIF private key, or a Hive master password ('P' and a WIF). */
const WIF_PATTERN = new RegExp(`(?<![${BASE58}])P?5[HJK][${BASE58}]{49}(?![${BASE58}])`, 'g');
const SECRET_ENV_NAME = /(^|_)WIF(_|$)|PASSWORD/;
/** Shorter values would hit ordinary words in the artifacts. */
const MIN_SECRET_LENGTH = 8;
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.webm', '.mp4', '.woff', '.woff2', '.ttf', '.wasm'
]);

/**
 * The values of the environment's key and password variables (`*_WIF_*`,
 * `*PASSWORD*`), raw and JSON-escaped, longest first.
 */
export function secretsFromEnv(env: NodeJS.ProcessEnv): string[] {
  const secrets = new Set<string>();
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.length < MIN_SECRET_LENGTH || !SECRET_ENV_NAME.test(name)) continue;
    secrets.add(value);
    secrets.add(JSON.stringify(value).slice(1, -1));
  }
  return [...secrets].sort((a, b) => b.length - a.length);
}

function redactLatin1(text: string, secrets: string[]): string {
  let result = text.replace(WIF_PATTERN, REDACTED);
  for (const secret of secrets) {
    result = result.split(Buffer.from(secret, 'utf8').toString('latin1')).join(REDACTED);
  }
  return result;
}

/** `text` with every WIF-shaped string and every one of `secrets` replaced. */
export function redactText(text: string, secrets: string[]): string {
  return Buffer.from(redactLatin1(Buffer.from(text, 'utf8').toString('latin1'), secrets), 'latin1').toString(
    'utf8'
  );
}

/**
 * `data` of a file named `name` with its secrets replaced, or null when it has
 * none. A zip archive is redacted entry by entry; images, media and fonts are
 * left alone. Throws UnsupportedZipError for a zip archive it cannot read.
 */
export function redactFileData(name: string, data: Buffer, secrets: string[]): Buffer | null {
  const extension = path.extname(name).toLowerCase();
  if (BINARY_EXTENSIONS.has(extension)) return null;
  if (extension === '.zip') {
    let changed = false;
    const entries = readZipEntries(data).map((entry) => {
      const redacted = redactFileData(entry.name, entry.data, secrets);
      if (!redacted) return entry;
      changed = true;
      return { name: entry.name, data: redacted };
    });
    return changed ? writeZip(entries) : null;
  }
  const text = data.toString('latin1');
  const redacted = redactLatin1(text, secrets);
  return redacted === text ? null : Buffer.from(redacted, 'latin1');
}

/**
 * Rewrites `file` without its secrets; true when it had any. Synchronous, so
 * that a reporter's onTestEnd, which Playwright does not await, finishes it
 * before the run goes on.
 */
export function redactFile(file: string, secrets: string[]): boolean {
  const redacted = redactFileData(file, fs.readFileSync(file), secrets);
  if (!redacted) return false;
  fs.writeFileSync(file, redacted);
  return true;
}

/**
 * Redacts `file`, or removes it when it is an archive it cannot read: that
 * could hold a secret, so it is dropped rather than shipped. Nothing when the
 * file is gone.
 */
export function redactFileOrRemove(file: string, secrets: string[]): void {
  if (!fs.existsSync(file)) return;
  try {
    redactFile(file, secrets);
  } catch (error) {
    if (!(error instanceof UnsupportedZipError)) throw error;
    fs.rmSync(file, { force: true });
    process.stderr.write(`secret-redaction: removed ${file}, an archive it cannot read (${error.message})\n`);
  }
}

/** Every regular file under `dir`; none when it does not exist. */
export function listFiles(dir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}
