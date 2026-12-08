import { test, expect } from '../support/fixture-proxy-test';
import { CHUNK_MARKERS } from '../support/initialChunks';
import { PostEditorPage } from '../support/pages/postEditorPage';
import { fillPostBody, gotoSubmitLoggedIn } from '../support/postCreationContext';
import {
  CODE_BLOCKS_MARKDOWN,
  collectScriptsContaining,
  expectCodeBlocksMarkdownRendered,
  expectHighlighted,
  expectThemeSwitchRecolours,
  highlightedBlocks,
  jsBlocksMarkdown,
  longTasksSinceScripts,
  observeLongTasks
} from '../support/syntaxHighlightContext';

/**
 * The post editor's live preview renders in the browser, so the client loads the syntax
 * highlighter (its own chunk) once the typed body has a tagged code block, then highlights it the
 * way the server does. Untagged, unknown-language and inline code stay plain; markup in a
 * highlighted block stays text.
 *
 * The preview highlights a body pasted at once, with nothing typed after it, on its first render
 * once the grammar has loaded: also many blocks of a grammar whose first use costs more than a
 * render's highlighting time (js), in tasks none of which is long.
 *
 * Fixtures: reuses `postCreate` (only the /submit.html page load hits the API).
 *
 * Replay:  pnpm --filter @hive/blog test:fixture -- syntaxHighlightEditor
 */

test.use({ fixtureTestName: 'postCreate', authenticatedUser: {} });

test('HL-03 — the editor preview highlights tagged code blocks', async ({ page }) => {
  const shikiScripts = collectScriptsContaining(page, CHUNK_MARKERS.shiki);
  await gotoSubmitLoggedIn(page);
  const editor = new PostEditorPage(page);
  await editor.validateDefaultPostEditorIsLoaded();
  await page.waitForLoadState('networkidle');
  expect(await shikiScripts(), 'nothing loads Shiki before the body has a tagged block').toEqual([]);

  await fillPostBody(page, CODE_BLOCKS_MARKDOWN);

  await expectCodeBlocksMarkdownRendered(editor.getPreviewContainer);
  expect(await shikiScripts(), 'the preview loaded Shiki on demand').not.toEqual([]);
  await expectThemeSwitchRecolours(highlightedBlocks(editor.getPreviewContainer).first());
});

test('HL-05 — the editor preview highlights a pasted body of js blocks without a further edit', async ({ page }) => {
  const blocks = 20;
  await page.addInitScript(observeLongTasks);
  const shikiScripts = collectScriptsContaining(page, CHUNK_MARKERS.shiki);
  await gotoSubmitLoggedIn(page);
  const editor = new PostEditorPage(page);
  await editor.validateDefaultPostEditorIsLoaded();
  const content = page.locator('div.cm-editor').locator('.cm-content').first();
  await content.click({ force: true });

  await page.keyboard.insertText(jsBlocksMarkdown(blocks));

  const highlighted = highlightedBlocks(editor.getPreviewContainer);
  await expect(highlighted).toHaveCount(blocks, { timeout: 15_000 });
  await expectHighlighted(highlighted.last());
  const longTasks = await longTasksSinceScripts(page, await shikiScripts());
  expect(longTasks.filter(({ duration }) => duration > 100)).toEqual([]);
});
