/**
 * Runs sign-in.spec.ts, which fails on purpose after typing a key and a
 * password (and has one test that passes), with every reporter CI uses and DOM snapshots in the trace, into
 * SECRET_CHECK_DIR. ../secret-redaction.test.ts drives it and scans the result.
 * SECRET_CHECK_UNREDACTED=1 leaves out the redaction, to show the scan finds
 * what it looks for. SECRET_CHECK_HANG=1 makes a third test hang, for the
 * check to kill the run after the failures and before the reporters' onEnd.
 */
import path from 'path';
import { defineConfig, devices, type ReporterDescription } from '@playwright/test';
import { FAILED_TEST_CAPTURES, browserUse, withSecretRedaction } from '../../shared-config';

const outDir = process.env.SECRET_CHECK_DIR;
if (!outDir) throw new Error('SECRET_CHECK_DIR names the directory the run writes into');

const reporters: ReporterDescription[] = [
  ['html', { open: 'never', outputFolder: path.join(outDir, 'playwright-report') }],
  ['junit', { outputFile: path.join(outDir, 'junit/results.xml') }],
  ['json', { outputFile: path.join(outDir, 'junit/results.json') }],
  ['blob', { outputDir: path.join(outDir, 'blob-report') }],
  ['list', { printSteps: false }]
];

export default defineConfig({
  testDir: __dirname,
  testMatch: 'sign-in.spec.ts',
  outputDir: path.join(outDir, 'test-results'),
  timeout: 30 * 1000,
  retries: 0,
  workers: 1,
  reporter: process.env.SECRET_CHECK_UNREDACTED ? reporters : withSecretRedaction(reporters),
  use: { ...browserUse(true), ...FAILED_TEST_CAPTURES },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
});
