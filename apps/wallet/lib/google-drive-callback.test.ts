import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';

// Under node's type stripping the `@ui/`, `@hive/` and `@smart-signer/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@ui/lib/logging': `data:text/javascript,${encodeURIComponent(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop });'
  )}`,
  '@hive/ui': new URL('../../../packages/ui/lib/html-escape-json.ts', import.meta.url).href,
  '@hive/middleware/lib/csp': `data:text/javascript,${encodeURIComponent(
    "export const NONCE_HEADER = 'x-nonce'; export const parseNonce = (value) => value ?? undefined;"
  )}`,
  '@smart-signer/lib/google-drive-return-url': new URL(
    '../../../packages/smart-signer/lib/google-drive-return-url.ts',
    import.meta.url
  ).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { default: handler } = await import('../pages/api/google-drive/callback.ts');

const NON_ASCII = { code: 'kod-zażółć', state: 'stan-gęślą-😀', error: 'błąd-日本' };

interface Answered {
  status: number;
  body: string;
  headers: Record<string, unknown>;
}

async function callback(query: Record<string, string>): Promise<Answered> {
  const answered: Answered = { status: 0, body: '', headers: {} };
  const res = {
    setHeader(name: string, value: unknown) {
      answered.headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      answered.status = code;
      return res;
    },
    send(body: string) {
      answered.body = body;
      return res;
    }
  };
  // The handler reads query and headers only, and answers through setHeader, status and send
  await handler({ query, headers: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return answered;
}

function scriptValue(html: string, name: string): unknown {
  const match = html.match(new RegExp(`var ${name} = (.*);`));
  assert.ok(match, `no ${name} in the page`);
  return JSON.parse(match[1]);
}

describe('/api/google-drive/callback', () => {
  it('declares UTF-8 in the Content-Type header and first in <head>', async () => {
    const answered = await callback({ code: 'abc' });
    assert.equal(answered.status, 200);
    assert.equal(answered.headers['content-type'], 'text/html; charset=utf-8');
    assert.match(answered.body, /<head>\s*<meta charset="utf-8">/);
  });

  it('writes non-ASCII query values as ASCII the script reads back unchanged', async () => {
    const { body } = await callback(NON_ASCII);
    assert.match(body, /^[\x00-\x7f]*$/);
    for (const [key, value] of Object.entries(NON_ASCII)) assert.equal(scriptValue(body, key), value);
  });
});
