/**
 * Keeps the keys and passwords tests type out of everything a run leaves
 * behind: error-context.md page snapshots, traces, attachments, step titles
 * (`Fill "<key>"`) and error texts in the HTML, JSON, junit and blob reports.
 *
 * Playwright calls reporters in config order, hands each the same test, step
 * and error objects, and awaits each onEnd before the next one. Listed first
 * (withSecretRedaction() in shared-config.ts), this reporter rewrites those
 * objects before the others read them, and rewrites the output directories'
 * files before the HTML and blob reporters copy them in their onEnd.
 *
 * A test's own output directory, and the workers' scratch directories that
 * hold its raw trace until the worker exits, are redacted as soon as the test
 * ends, so a run killed later (a job timeout, a cancel) leaves no key in what
 * it finished. The end-of-run pass over every output directory stays as the
 * backstop.
 *
 * Output a test prints itself is redacted for the reports built at the end,
 * not for the blob report, which records it as it arrives.
 */
import type { FullConfig, Reporter, TestError, TestResult, TestStep } from '@playwright/test/reporter';
import fs from 'node:fs';
import path from 'node:path';
import { listFiles, redactFileData, redactFileOrRemove, redactText, secretsFromEnv } from './secret-redaction.ts';

interface IAnnotated {
  annotations: Array<{ description?: string }>;
}

/** The worker-scoped directories Playwright keeps raw traces in until the worker exits. */
const WORKER_ARTIFACTS_DIR = /^\.playwright-artifacts-\d+$/;

interface IAttachment {
  name: string;
  contentType: string;
  path?: string;
  body?: Buffer;
}

export default class SecretRedactionReporter implements Reporter {
  private readonly secrets = secretsFromEnv(process.env);
  private readonly files = new Set<string>();
  /** Size and mtime of each file the per-test pass checked, to skip it while unchanged. */
  private readonly checked = new Map<string, string>();
  private outputDirs: string[] = [];

  printsToStdio(): boolean {
    return false;
  }

  onBegin(config: FullConfig): void {
    this.outputDirs = [...new Set(config.projects.map((project) => project.outputDir))];
  }

  onStepBegin(_test: unknown, _result: TestResult, step: TestStep): void {
    this.redactStep(step);
  }

  onStepEnd(_test: unknown, _result: TestResult, step: TestStep): void {
    this.redactStep(step);
    if (step.error) this.redactStrings(step.error);
    this.redactAnnotations(step);
    this.redactAttachments(step.attachments);
  }

  onTestEnd(_test: unknown, result: TestResult): void {
    for (const error of result.errors) this.redactStrings(error);
    if (result.error) this.redactStrings(result.error);
    this.redactAnnotations(result);
    this.redactAttachments(result.attachments);
    result.stdout = result.stdout.map((chunk) => this.redactChunk(chunk));
    result.stderr = result.stderr.map((chunk) => this.redactChunk(chunk));
    this.redactTestFiles(result.attachments);
  }

  onError(error: TestError): void {
    this.redactStrings(error);
  }

  onEnd(): void {
    for (const dir of this.outputDirs) {
      for (const file of listFiles(dir)) this.files.add(file);
    }
    for (const file of this.files) redactFileOrRemove(file, this.secrets);
  }

  private redact(text: string): string {
    return redactText(text, this.secrets);
  }

  private redactChunk(chunk: string | Buffer): string | Buffer {
    if (typeof chunk === 'string') return this.redact(chunk);
    return redactFileData('', chunk, this.secrets) ?? chunk;
  }

  /**
   * Every string in `target`, at any depth: an error carries the matchers' page
   * snapshot in an undeclared `errorContext`, a step its call's arguments in
   * `params`.
   */
  private redactStrings(target: object): void {
    for (const [key, value] of Object.entries(target)) {
      if (typeof value === 'string') Object.assign(target, { [key]: this.redact(value) });
      else if (value && typeof value === 'object' && !Buffer.isBuffer(value)) this.redactStrings(value);
    }
  }

  private redactStep(step: TestStep): void {
    step.title = this.redact(step.title);
    for (const [key, value] of Object.entries(step)) {
      if (typeof value === 'string') Object.assign(step, { [key]: this.redact(value) });
    }
    if ('params' in step && step.params && typeof step.params === 'object') this.redactStrings(step.params);
  }

  private redactAnnotations(owner: IAnnotated): void {
    for (const annotation of owner.annotations) {
      if (annotation.description) annotation.description = this.redact(annotation.description);
    }
  }

  private redactAttachments(attachments: IAttachment[]): void {
    for (const attachment of attachments) {
      if (attachment.path) this.files.add(attachment.path);
      if (attachment.body && !/^(image|video)\//.test(attachment.contentType)) {
        attachment.body = redactFileData(attachment.name, attachment.body, this.secrets) ?? attachment.body;
      }
    }
  }

  /**
   * The files of a finished test: its attachments, every file of the test's
   * directory under a project's outputDir that one of them lies in (the trace,
   * error-context.md, screenshots and what the test wrote itself), and the
   * workers' scratch directories.
   *
   * A scratch directory also holds the raw trace of a test another worker is
   * still running; rewriting it can drop an event that worker appends between
   * the read and the write.
   */
  private redactTestFiles(attachments: IAttachment[]): void {
    const files = new Set<string>();
    for (const { path: file } of attachments) {
      if (!file) continue;
      files.add(file);
      const testDir = this.testDirOf(file);
      if (testDir) for (const other of listFiles(testDir)) files.add(other);
    }
    for (const dir of this.workerArtifactsDirs()) for (const file of listFiles(dir)) files.add(file);
    for (const file of files) this.redactIfChanged(file);
  }

  private workerArtifactsDirs(): string[] {
    return this.outputDirs.flatMap((dir) => {
      if (!fs.existsSync(dir)) return [];
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && WORKER_ARTIFACTS_DIR.test(entry.name))
        .map((entry) => path.join(dir, entry.name));
    });
  }

  private redactIfChanged(file: string): void {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    const version = `${stat.size}:${stat.mtimeMs}`;
    if (this.checked.get(file) === version) return;
    redactFileOrRemove(file, this.secrets);
    const after = fs.statSync(file, { throwIfNoEntry: false });
    if (after) this.checked.set(file, `${after.size}:${after.mtimeMs}`);
  }

  /** outputDir/<test's directory> holding `file`, or null when it lies outside every outputDir. */
  private testDirOf(file: string): string | null {
    for (const dir of this.outputDirs) {
      const relative = path.relative(dir, file);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
      const [first, ...rest] = relative.split(path.sep);
      return rest.length ? path.join(dir, first) : null;
    }
    return null;
  }
}
