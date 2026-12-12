import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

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
    // next ships CommonJS without an exports map: ESM needs the file name
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    return nextResolve(specifier, context);
  }
});

const { NextRequest } = await import('next/server');
const { GET } = await import('../app/api/google-drive/callback/route.ts');

const NON_ASCII = { code: 'kod-zażółć', state: 'stan-gęślą-😀', error: 'błąd-日本' };

function scriptValue(html: string, name: string): unknown {
  const match = html.match(new RegExp(`var ${name} = (.*);`));
  assert.ok(match, `no ${name} in the page`);
  return JSON.parse(match[1]);
}

describe('GET /api/google-drive/callback', () => {
  it('declares UTF-8 in the Content-Type header and first in <head>', async () => {
    const response = await GET(new NextRequest('https://denser.example.org/api/google-drive/callback?code=abc'));
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.match(await response.text(), /<head>\s*<meta charset="utf-8">/);
  });

  it('writes non-ASCII query values as ASCII the script reads back unchanged', async () => {
    const url = new URL('https://denser.example.org/api/google-drive/callback');
    for (const [key, value] of Object.entries(NON_ASCII)) url.searchParams.set(key, value);
    const bytes = new Uint8Array(await (await GET(new NextRequest(url))).arrayBuffer());
    assert.ok(bytes.every((byte) => byte < 0x80), 'the page has a non-ASCII byte');
    const html = new TextDecoder().decode(bytes);
    for (const [key, value] of Object.entries(NON_ASCII)) assert.equal(scriptValue(html, key), value);
  });
});
