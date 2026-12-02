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
 * Output a test prints itself is redacted for the reports built at the end,
 * not for the blob report, which records it as it arrives.
 */
import type { FullConfig, Reporter, TestError, TestResult, TestStep } from '@playwright/test/reporter';
import fs from 'node:fs';
import { listFiles, redactFile, redactFileData, redactText, secretsFromEnv } from './secret-redaction.ts';
import { UnsupportedZipError } from './zip-archive.ts';

interface IAnnotated {
  annotations: Array<{ description?: string }>;
}

interface IAttachment {
  name: string;
  contentType: string;
  path?: string;
  body?: Buffer;
}

export default class SecretRedactionReporter implements Reporter {
  private readonly secrets = secretsFromEnv(process.env);
  private readonly files = new Set<string>();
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
  }

  onError(error: TestError): void {
    this.redactStrings(error);
  }

  async onEnd(): Promise<void> {
    for (const dir of this.outputDirs) {
      for (const file of await listFiles(dir)) this.files.add(file);
    }
    for (const file of this.files) await this.redactFileOrRemove(file);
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

  private async redactFileOrRemove(file: string): Promise<void> {
    if (!fs.existsSync(file)) return;
    try {
      await redactFile(file, this.secrets);
    } catch (error) {
      if (!(error instanceof UnsupportedZipError)) throw error;
      // An archive it cannot read could hold a secret: drop it rather than ship it.
      await fs.promises.rm(file, { force: true });
      process.stderr.write(
        `secret-redaction: removed ${file}, an archive it cannot read (${error.message})\n`
      );
    }
  }
}
