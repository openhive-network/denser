import { test, expect } from '../support/fixture-proxy-test';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { fillPostBody, gotoSubmitLoggedIn } from '../support/postCreationContext';
import {
  CODE_BLOCKS_MARKDOWN,
  collectHighlightWorkerStarts,
  expectCodeBlocksMarkdownRendered,
  expectHighlighted,
  expectThemeSwitchRecolours,
  highlightedBlocks,
  jsBlocksMarkdown,
  longTasksSince,
  observeLongTasks,
  plainBlocks,
  STALLING_CODE_MARKDOWN
} from '../support/syntaxHighlightContext';

/**
 * The post editor's live preview renders in the browser, so the client starts the syntax
 * highlighter (a Web Worker of its own) once the typed body has a tagged code block, then
 * highlights it the way the server does. Untagged, unknown-language and inline code stay plain; markup in a
 * highlighted block stays text.
 *
 * The preview highlights a body pasted at once, with nothing typed after it, on its first render
 * once the grammar has loaded: also many blocks of a grammar whose first use costs more than a
 * render's highlighting time (js), in tasks none of which is long. Lines that stall a grammar's
 * regexes for minutes stay plain without a long task: the highlight worker is ended at the block's
 * time, and a new one highlights the blocks after them.
 *
 * Fixtures: reuses `postCreate` (only the /submit.html page load hits the API).
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- syntaxHighlightEditor
 */

test.use({ fixtureTestName: 'postCreate', authenticatedUser: {} });

test('HL-03 — the editor preview highlights tagged code blocks', async ({ page }) => {
  const highlightWorkerStarts = collectHighlightWorkerStarts(page);
  await gotoSubmitLoggedIn(page);
  const editor = new PostEditorPage(page);
  await editor.validateDefaultPostEditorIsLoaded();
  await page.waitForLoadState('networkidle');
  expect(await highlightWorkerStarts(), 'no highlight worker before the body has a tagged block').toEqual([]);

  await fillPostBody(page, CODE_BLOCKS_MARKDOWN);

  await expectCodeBlocksMarkdownRendered(editor.getPreviewContainer);
  expect(await highlightWorkerStarts(), 'the preview started the highlight worker on demand').not.toEqual([]);
  await expectThemeSwitchRecolours(highlightedBlocks(editor.getPreviewContainer).first());
});

test('HL-05 — the editor preview highlights a pasted body of js blocks without a further edit', async ({ page }) => {
  const blocks = 20;
  await page.addInitScript(observeLongTasks);
  const highlightWorkerStarts = collectHighlightWorkerStarts(page);
  await gotoSubmitLoggedIn(page);
  const editor = new PostEditorPage(page);
  await editor.validateDefaultPostEditorIsLoaded();
  const content = page.locator('div.cm-editor').locator('.cm-content').first();
  await content.click({ force: true });

  await page.keyboard.insertText(jsBlocksMarkdown(blocks));

  const highlighted = highlightedBlocks(editor.getPreviewContainer);
  await expect(highlighted).toHaveCount(blocks, { timeout: 15_000 });
  await expectHighlighted(highlighted.last());
  const longTasks = await longTasksSince(page, Math.min(...(await highlightWorkerStarts())));
  expect(longTasks.filter(({ duration }) => duration > 100)).toEqual([]);
});

test('HL-06 — the editor preview leaves blocks that stall their grammar plain, the main thread free', async ({
  page
}) => {
  await page.addInitScript(observeLongTasks);
  const highlightWorkerStarts = collectHighlightWorkerStarts(page);
  await gotoSubmitLoggedIn(page);
  const editor = new PostEditorPage(page);
  await editor.validateDefaultPostEditorIsLoaded();
  const content = page.locator('div.cm-editor').locator('.cm-content').first();
  await content.click({ force: true });

  await page.keyboard.insertText(STALLING_CODE_MARKDOWN);

  const highlighted = highlightedBlocks(editor.getPreviewContainer);
  await expect(highlighted).toHaveCount(1, { timeout: 15_000 });
  await expectHighlighted(highlighted);
  await expect(highlighted).toHaveText('const answer = 42;');
  await expect(plainBlocks(editor.getPreviewContainer)).toHaveCount(2);
  const longTasks = await longTasksSince(page, Math.min(...(await highlightWorkerStarts())));
  expect(longTasks.filter(({ duration }) => duration > 100)).toEqual([]);
});
