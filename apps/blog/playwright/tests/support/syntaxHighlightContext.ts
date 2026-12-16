import type { Locator, Page } from '@playwright/test';
import { expect } from './fixture-proxy-test';

/**
 * Helpers for specs of fenced code blocks highlighted by @hive/renderer's SyntaxHighlightPlugin.
 * A highlighted block is a `pre.shiki` whose token spans carry both themes' colours.
 */

/** Highlighted blocks inside a rendered body. */
export const highlightedBlocks = (body: Locator): Locator => body.locator('pre.shiki');

/** Code blocks left plain: no Shiki markup inside. */
export const plainBlocks = (body: Locator): Locator => body.locator('pre:not(.shiki) > code');

/** Inline code, outside any `pre`. */
export const inlineCode = (body: Locator): Locator => body.locator(':not(pre) > code');

/** Expects `block` to be highlighted: Shiki's line spans with light and dark colours per token. */
export async function expectHighlighted(block: Locator): Promise<void> {
  await expect(block).toHaveClass(/\bshiki\b/);
  await expect(block.locator('span.line').first()).toBeAttached();
  const tokenStyle = await block.locator('span.line span[style]').first().getAttribute('style');
  expect(tokenStyle).toMatch(/--shiki-light:#[0-9a-f]{3,8}/i);
  expect(tokenStyle).toMatch(/--shiki-dark:#[0-9a-f]{3,8}/i);
}

/**
 * Collects, from now on, the URL of every script the page loads whose code contains `marker`.
 * Await the returned function once the page has settled.
 */
export function collectScriptsContaining(page: Page, marker: string): () => Promise<string[]> {
  const checks: Promise<string | undefined>[] = [];
  page.on('response', (response) => {
    if (response.request().resourceType() !== 'script') return;
    checks.push(
      response
        .text()
        .then((code) => (code.includes(marker) ? response.url() : undefined))
        .catch(() => undefined)
    );
  });
  return async () => (await Promise.all(checks)).filter((url): url is string => url !== undefined);
}

/**
 * Collects, from now on, the page time at which each Worker the page starts from the app's own
 * bundle (under /_next/static: the code highlighter's) started, a little after it did. Await the
 * returned function once the page has settled.
 */
export function collectHighlightWorkerStarts(page: Page): () => Promise<number[]> {
  const starts: Promise<number>[] = [];
  page.on('worker', (worker) => {
    if (new URL(worker.url()).pathname.includes('/_next/static/')) starts.push(page.evaluate(() => performance.now()));
  });
  return () => Promise.all(starts);
}

/** React hydration-mismatch signatures: minified prod codes + dev text. */
const HYDRATION_ERROR = /Minified React error #(418|423|425|421|422)\b|hydrat|did not match|Text content does not match/i;

/** Collects hydration errors the page reports from now on. */
export function collectHydrationErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && HYDRATION_ERROR.test(msg.text())) errors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    if (HYDRATION_ERROR.test(err.message)) errors.push(err.message);
  });
  return errors;
}

/**
 * Expects the theme switch to recolour `block` in place: a token shows its `--shiki-light` colour,
 * then, once `html` gets the `dark` class, its `--shiki-dark` one, as the same node (no re-render).
 */
export async function expectThemeSwitchRecolours(block: Locator): Promise<void> {
  const colours = await block.evaluate((pre) => {
    const tokens = Array.from(pre.querySelectorAll<HTMLElement>('span.line span[style]'));
    const token = tokens.find(
      (span) => span.style.getPropertyValue('--shiki-light') !== span.style.getPropertyValue('--shiki-dark')
    );
    if (!token) return null;
    const computedColour = (value: string) => {
      const probe = document.createElement('span');
      probe.style.color = value;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    const root = document.documentElement;
    const wasDark = root.classList.contains('dark');
    root.classList.remove('dark');
    const light = getComputedStyle(token).color;
    root.classList.add('dark');
    const dark = getComputedStyle(token).color;
    root.classList.toggle('dark', wasDark);
    return {
      light,
      dark,
      expectedLight: computedColour(token.style.getPropertyValue('--shiki-light')),
      expectedDark: computedColour(token.style.getPropertyValue('--shiki-dark')),
      sameNode: token.isConnected && pre.contains(token)
    };
  });
  expect(colours, 'a token whose light and dark colours differ').not.toBeNull();
  expect(colours?.light).toBe(colours?.expectedLight);
  expect(colours?.dark).toBe(colours?.expectedDark);
  expect(colours?.light).not.toBe(colours?.dark);
  expect(colours?.sameNode).toBe(true);
}

/**
 * Markdown with code blocks of every kind, as the browser renders them: highlighted `js`,
 * `python`, `html` (carrying markup that must stay text) and `cpp` (the costliest grammar to
 * compile), plain untagged and unknown-language blocks, inline code.
 */
export const CODE_BLOCKS_MARKDOWN = [
  'Inline `answer = 42` code.',
  '',
  '```js',
  'const answer = 42;',
  '```',
  '',
  '```python',
  'answer = 42',
  '```',
  '',
  '```html',
  '<img src=x onerror=alert(1)>',
  '```',
  '',
  '```cpp',
  'int answer = 42;',
  '```',
  '',
  '```',
  'untagged block',
  '```',
  '',
  '```cobol',
  'DISPLAY ANSWER',
  '```'
].join('\n');

/**
 * Markdown with two blocks whose single lines take a grammar's regexes exponential time, minutes
 * in all (Go: struct_variable_types_fields_multi, CSS: an attribute selector's escapes), then an
 * ordinary js block, which the highlight worker reaches only once it has given up both.
 */
export const STALLING_CODE_MARKDOWN = [
  '```go',
  `struct{a ${'chan <- '.repeat(16)}!`,
  '```',
  '',
  '```css',
  `[ ${'\\a'.repeat(30)}!`,
  '```',
  '',
  '```js',
  'const answer = 42;',
  '```'
].join('\n');

/** Expects `body`, rendered in the browser, to show CODE_BLOCKS_MARKDOWN: four blocks highlighted, the rest plain. */
export async function expectCodeBlocksMarkdownRendered(body: Locator): Promise<void> {
  const highlighted = highlightedBlocks(body);
  await expect(highlighted).toHaveCount(4);
  const texts = ['const answer = 42;', 'answer = 42', '<img src=x onerror=alert(1)>', 'int answer = 42;'];
  for (const [index, text] of texts.entries()) {
    await expectHighlighted(highlighted.nth(index));
    await expect(highlighted.nth(index)).toHaveText(text);
  }
  await expect(body.locator('img')).toHaveCount(0);
  // toContainText: the editor may indent the text typed after the last fence
  await expect(plainBlocks(body)).toContainText(['untagged block', 'DISPLAY ANSWER']);
  await expect(inlineCode(body)).toHaveText('answer = 42');
  await expect(inlineCode(body).locator('span')).toHaveCount(0);
}

/**
 * Markdown of `count` different multi-line `js` blocks, using constructs (classes, regexes,
 * templates, async methods, optional chaining) whose grammar rules a one-line sample doesn't reach.
 */
export function jsBlocksMarkdown(count: number): string {
  return Array.from({ length: count }, (_, index) =>
    [
      `Script ${index}:`,
      '',
      '```js',
      `class Service${index} extends BaseService {`,
      `  #retries = ${index + 1};`,
      '  constructor(options = {}) {',
      `    super({ ...options, name: \`service-${index}\` });`,
      `    this.pattern = /^\\/api\\/v${index}\\/(\\w+)$/i;`,
      '  }',
      '  async handle(request) {',
      '    const [, resource] = request.url.match(this.pattern) ?? [];',
      `    return resource ? await this.db?.query('SELECT 1', [resource, 0x1f + ${index}]) : null;`,
      '  }',
      '}',
      '```',
      ''
    ].join('\n')
  ).join('\n');
}

interface TaskTiming {
  startTime: number;
  duration: number;
}

type LongTaskWindow = Window & { longTasks?: TaskTiming[] };

/** Init script: records the page's long tasks. Read with longTasksSince. */
export function observeLongTasks(): void {
  const longTasks: TaskTiming[] = [];
  (window as LongTaskWindow).longTasks = longTasks;
  new PerformanceObserver((list) => {
    for (const { startTime, duration } of list.getEntries()) longTasks.push({ startTime, duration });
  }).observe({ type: 'longtask', buffered: true });
}

/** The long tasks observeLongTasks recorded that started at page time `since` or later. */
export async function longTasksSince(page: Page, since: number): Promise<TaskTiming[]> {
  return page.evaluate(
    (from) => ((window as LongTaskWindow).longTasks ?? []).filter(({ startTime }) => startTime >= from),
    since
  );
}
