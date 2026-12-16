import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const PROXY = 'https://images.hive.blog';
const ENCODINGS = '__bodyImageBase58Encodings';

// Node resolves neither the tsconfig path alias nor an extensionless import: point `@ui/…` at the
// package's TypeScript source, give it a fixed image proxy instead of the env-read one, and count
// the base58 encodings with a stand-in for multihashes (a byte per base58 character).
const UI_ALIAS = '@ui/';
const STUBS: Record<string, string> = {
  '@hive/ui/config/public-vars': `export const configuredImagesEndpoint = '${PROXY}';`,
  multihashes: [
    "const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';",
    'export default {',
    '  toB58String(bytes) {',
    `    globalThis.${ENCODINGS} = (globalThis.${ENCODINGS} ?? 0) + 1;`,
    "    return Array.from(bytes, (byte) => ALPHABET[byte % 58]).join('');",
    '  }',
    '};'
  ].join('\n')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) {
      return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    }
    if (!specifier.startsWith(UI_ALIAS)) return nextResolve(specifier, context);
    const source = new URL(`../../../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
    return nextResolve(source.href, context);
  }
});

const { getBodyImageSrcSet } = await import('./body-image-sources.ts');
const { proxifyImageSrc } = await import('@ui/lib/proxify-images');

const encodings = (): number => Reflect.get(globalThis, ENCODINGS) ?? 0;

/** The proxied src and srcset of a body image, as the post renderer asks for them (renderer.ts). */
const renderImage = (url: string) => ({ src: proxifyImageSrc(url, 1536, 0), srcset: getBodyImageSrcSet(url) });

const pathOf = (proxied: string) => new URL(proxied).pathname;

describe('body image sources', () => {
  it('encodes each image URL to base58 once per render, for its src and every srcset width', () => {
    const urls = ['https://example.com/a.jpg', 'https://example.com/b.png', 'https://files.peakd.com/c/d.jpeg'];
    const before = encodings();
    const rendered = urls.map(renderImage);
    assert.equal(encodings() - before, urls.length);

    for (const { src, srcset } of rendered) {
      const candidates = srcset.split(', ');
      assert.equal(candidates.length, 5);
      for (const candidate of candidates) assert.equal(pathOf(candidate.split(' ')[0]), pathOf(src));
    }
  });

  it('gives the same sources when the image is rendered again, without encoding it again', () => {
    const url = 'https://example.com/again.jpg';
    const first = renderImage(url);
    const before = encodings();
    assert.deepEqual(renderImage(url), first);
    assert.equal(encodings() - before, 0);
  });

  it('asks for every width as WebP with the encoder profile, and serves a GIF or SVG as is', () => {
    const candidates = getBodyImageSrcSet('https://files.peakd.com/a/screenshot.png').split(', ');
    assert.deepEqual(
      candidates.map((candidate) => candidate.split(' ')[1]),
      ['480w', '640w', '768w', '1024w', '1536w']
    );
    for (const candidate of candidates) {
      const { search } = new URL(candidate.split(' ')[0]);
      assert.equal(search, `?format=webp&mode=fit&width=${parseInt(candidate.split(' ')[1], 10)}&enc=1`);
    }
    assert.equal(getBodyImageSrcSet('https://example.com/anim.gif'), '');
    assert.equal(getBodyImageSrcSet('https://example.com/logo.svg'), '');
  });

  it('encodes each other URL to a path of its own', () => {
    const before = encodings();
    const one = renderImage('https://example.com/one.jpg').src;
    const two = renderImage('https://example.com/two.jpg').src;
    assert.notEqual(pathOf(one), pathOf(two));
    assert.equal(encodings() - before, 2);
  });
});
