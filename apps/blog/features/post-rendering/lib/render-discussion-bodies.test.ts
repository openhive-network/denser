import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { format } from 'node:util';
import type { Entry } from '@hive/common-hiveio-packages/wax';

/** The bodies rendered and the lines logged; the renderer is stood in, and takes `renderMs` of a mocked clock. */
interface Harness {
  now: number;
  renderMs: number;
  warnings: unknown[][];
  errors: unknown[][];
}
const harness: Harness = { now: 0, renderMs: 0, warnings: [], errors: [] };
Object.assign(globalThis, { renderBodiesHarness: harness });

const stub = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.renderBodiesHarness;\n${source}`)}`;
const listsUrl = new URL('../../../../../packages/ui/config/lists/compromised-accounts.ts', import.meta.url).href;
const MODULES: Record<string, string> = {
  '@hive/ui/config/lists/compromised-accounts': listsUrl,
  '@hive/renderer': stub('export class HighlightBudget { refusedBlocks = 0; timedOutBlocks = 0; }'),
  '@ui/lib/logging': stub(
    'export const getLogger = () => ({ warn: (...args) => h.warnings.push(args), error: (...args) => h.errors.push(args) });'
  ),
  './renderer': stub('export const withSyntaxHighlightBudget = (budget, render) => render();'),
  './render-body': stub(
    `export const renderBody = (body) => {
      h.now += h.renderMs;
      if (body === 'throws') throw new Error('cannot render');
      return '<p>' + body + '</p>';
    };`
  )
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = MODULES[specifier];
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  }
});

const { renderDiscussionBodies } = await import('./render-discussion-bodies.ts');
const { setOnChainCompromisedAccounts } = await import(
  '../../../../../packages/ui/config/lists/compromised-accounts.ts'
);

const IN_REPO_LISTED = 'hive.airdrop';

function entry(author: string, depth = 1, body = `body of ${author}`): Entry {
  const fields: Partial<Entry> = { author, permlink: 'a-permlink', body, depth };
  // Only these fields are read
  return fields as Entry;
}

const discussionOf = (...entries: Entry[]): Record<string, Entry> =>
  Object.fromEntries(entries.map((reply) => [`${reply.author}/${reply.permlink}`, reply]));

beforeEach(() => {
  Object.assign(harness, { now: 0, renderMs: 0, warnings: [], errors: [] });
  mock.method(performance, 'now', () => harness.now);
});

afterEach(() => {
  mock.restoreAll();
  setOnChainCompromisedAccounts([]);
});

describe('the bodies of listed accounts', () => {
  it('are left out, for either list, and those of their neighbours rendered', () => {
    setOnChainCompromisedAccounts(['listed-on-chain']);
    const replies = discussionOf(entry(IN_REPO_LISTED), entry('listed-on-chain'), entry('bob'));
    const rendered = renderDiscussionBodies(entry('alice', 0), replies);
    assert.deepEqual(Object.keys(rendered), ['alice/a-permlink', 'bob/a-permlink']);
    assert.equal(rendered['bob/a-permlink'].html, '<p>body of bob</p>');
  });

  it('are left out when the post itself is theirs', () => {
    const rendered = renderDiscussionBodies(entry(IN_REPO_LISTED, 0), discussionOf(entry('bob')));
    assert.deepEqual(Object.keys(rendered), ['bob/a-permlink']);
  });
});

describe('the slow body line', () => {
  const warningLines = () => harness.warnings.map((args) => format(...args));

  it('names the body, its size in UTF-8 bytes and the time, from 500 ms on', () => {
    harness.renderMs = 500;
    renderDiscussionBodies(null, discussionOf(entry('bob', 1, 'zażółć')));
    assert.deepEqual(warningLines(), ['Slow body: author=bob permlink=a-permlink bytes=10 ms=500']);
  });

  it('is written for a body that then fails to render', () => {
    harness.renderMs = 7_000;
    assert.deepEqual(renderDiscussionBodies(null, discussionOf(entry('bob', 1, 'throws'))), {});
    assert.deepEqual(warningLines(), ['Slow body: author=bob permlink=a-permlink bytes=6 ms=7000']);
    assert.equal(harness.errors.length, 1);
  });

  it('is not written for a faster body', () => {
    harness.renderMs = 499;
    renderDiscussionBodies(entry('alice', 0), discussionOf(entry('bob')));
    assert.deepEqual(warningLines(), []);
  });
});
