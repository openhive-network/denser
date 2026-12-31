import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const IMAGES = 'https://images.example.org';
const PUBLIC_VARS = `data:text/javascript,export const configuredImagesEndpoint = '${IMAGES}';`;

// Under node's type stripping the alias does not resolve
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@hive/ui/config/public-vars') return { url: PUBLIC_VARS, shortCircuit: true };
    if (!specifier.startsWith('@hive/ui/')) return nextResolve(specifier, context);
    const source = new URL(`../../../ui/${specifier.slice('@hive/ui/'.length)}.ts`, import.meta.url);
    return nextResolve(source.href, context);
  }
});

const { oauthPicture } = await import('./profile-picture.ts');

const DEFAULT_AVATAR = `${IMAGES}/DQmb2HNSGKN3pakguJ4ChCRjgkVuDN9WniFRPmrxoJ4sjR4`;
const PROXIED = /^https:\/\/images\.example\.org\/p\/[1-9A-HJ-NP-Za-km-z]+\?format=match&mode=fit$/;

describe('oauthPicture', () => {
  it('gives a picture on the images host as it is', () => {
    const paths = [
      '/DQmHash/me.png',
      '/u/alice/avatar/large',
      '/p/2bP4pJr4?format=match',
      '/0x0/https://example.net/a.png'
    ];
    for (const path of paths) assert.equal(oauthPicture(`${IMAGES}${path}`), `${IMAGES}${path}`);
  });

  it('puts a picture of any other host through the image proxy', () => {
    const others = [
      'https://example.net/me.png',
      `${IMAGES}@10.0.0.1/me.png`,
      `${IMAGES}:443@10.0.0.1/me.png`,
      `${IMAGES}.example.net/me.png`,
      `${IMAGES}:8443/me.png`,
      'http://images.example.org/me.png',
      'images.example.org/me.png'
    ];
    for (const picture of others) assert.match(oauthPicture(picture), PROXIED, picture);
  });

  it('writes an address on the images host so that no reader takes it for another host', () => {
    assert.equal(oauthPicture(`${IMAGES}\\@10.0.0.1/me.png`), `${IMAGES}/@10.0.0.1/me.png`);
    assert.equal(oauthPicture(` ${IMAGES}/\nme.png`), `${IMAGES}/me.png`);
  });

  it('gives the default avatar without a picture, or for one that is no address the proxy takes', () => {
    const tooLong = `https://example.net/${'x'.repeat(2048)}`;
    for (const picture of [undefined, null, '', 42, { url: 'https://example.net/me.png' }, tooLong]) {
      assert.equal(oauthPicture(picture), DEFAULT_AVATAR);
    }
  });
});
