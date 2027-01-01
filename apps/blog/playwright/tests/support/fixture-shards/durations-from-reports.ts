/**
 * Prints durations.json from reports of the fixture suite: the seconds every
 * attempt of each spec file's tests took. Takes Playwright JSON reports
 * (`*.json`) and junit files (`*.xml`) of all shards, of one run or several:
 * a spec found in several reports gets the median of its times, as a shard runs
 * whole files. README.md, "Fixture shards", says where to get them.
 *
 *   node playwright/tests/support/fixture-shards/durations-from-reports.ts \
 *     results-1.json results-2.json results-3.json results-4.json \
 *     > "$TMPDIR/durations.json"
 */
import fs from 'fs';
import { median, type SpecDurations } from './shard-specs.ts';

interface IReportSuite {
  file: string;
  specs?: { tests: { results: { duration: number }[] }[] }[];
  suites?: IReportSuite[];
}

function suiteMs(suite: IReportSuite): number {
  const own = (suite.specs ?? [])
    .flatMap((spec) => spec.tests)
    .flatMap((test) => test.results)
    .reduce((sum, result) => sum + result.duration, 0);
  return (suite.suites ?? []).reduce((sum, child) => sum + suiteMs(child), own);
}

function jsonTimes(report: string): [string, number][] {
  const { suites } = JSON.parse(report) as { suites: IReportSuite[] };
  return suites.map((suite) => [suite.file, suiteMs(suite) / 1000]);
}

/** One entry per `<testsuite>` of a spec file; the gate's `basepath › <spec>` suites are not the shard's share. */
function junitTimes(report: string): [string, number][] {
  return [...report.matchAll(/<testsuite\s[^>]*>/g)].flatMap(([tag]): [string, number][] => {
    const name = tag.match(/\sname="([\w.-]+\.spec\.ts)"/)?.[1];
    const time = tag.match(/\stime="([\d.]+)"/)?.[1];
    return name && time ? [[name, Number(time)]] : [];
  });
}

/** Seconds by spec file; a spec that several projects run has one entry for each. */
function reportDurations(file: string): SpecDurations {
  const report = fs.readFileSync(file, 'utf-8');
  const durations: SpecDurations = {};
  for (const [spec, seconds] of file.endsWith('.xml') ? junitTimes(report) : jsonTimes(report)) {
    durations[spec] = (durations[spec] ?? 0) + seconds;
  }
  return durations;
}

const times: Record<string, number[]> = {};
for (const file of process.argv.slice(2)) {
  for (const [spec, seconds] of Object.entries(reportDurations(file))) {
    (times[spec] ??= []).push(seconds);
  }
}
const sorted = Object.fromEntries(
  Object.entries(times)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([spec, seconds]) => [spec, Math.round(median(seconds) * 10) / 10])
);
process.stdout.write(JSON.stringify(sorted, null, 2) + '\n');
