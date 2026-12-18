import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeRedirectPath,
  legacyRedirectLocation,
  lowerCasedAccountSegment,
  lowerCasedSegment
} from './legacy-redirects.ts';

const isLowerWord = (value: string) => /^[a-z0-9-]+$/.test(value);

describe('isSafeRedirectPath', () => {
  test('takes a path of one leading slash', () => {
    for (const path of ['/@alice', '/created/hive', '/wallet/~witnesses', '/hive-1/@alice/post?x=1']) {
      assert.equal(isSafeRedirectPath(path), true, path);
    }
  });

  test('refuses a path another host could be read from, as given or percent-decoded', () => {
    for (const path of [
      '',
      '@alice',
      'https://evil.example/',
      '//evil.example/@alice',
      '/\\evil.example/@alice',
      '/%2F/evil.example',
      '/%2fevil.example',
      '/%5Cevil.example',
      '%2F%2Fevil.example',
      '/\t/evil.example',
      '/%09/evil.example',
      '/%E0%A4%A' // does not decode
    ]) {
      assert.equal(isSafeRedirectPath(path), false, JSON.stringify(path));
    }
  });
});

describe('lowerCasedSegment', () => {
  test('lower-cases a decoded segment into a valid one, saying whether it changed', () => {
    assert.deepEqual(lowerCasedSegment('Hive', isLowerWord), { value: 'hive', changed: true });
    assert.deepEqual(lowerCasedSegment('hive', isLowerWord), { value: 'hive', changed: false });
    assert.deepEqual(lowerCasedSegment('Hive%2D1', isLowerWord), { value: 'hive-1', changed: true });
  });

  test('gives null for a segment invalid once lower-cased or not decoding', () => {
    assert.equal(lowerCasedSegment('Hi_ve', isLowerWord), null);
    assert.equal(lowerCasedSegment('%2F%2Fevil', isLowerWord), null);
    assert.equal(lowerCasedSegment('%E0%A4%A', isLowerWord), null);
  });
});

describe('lowerCasedAccountSegment', () => {
  test('lower-cases the account of an @ or %40 segment', () => {
    for (const segment of ['@Alice', '%40Alice', '@ALICE']) {
      assert.deepEqual(lowerCasedAccountSegment(segment, isLowerWord), { value: 'alice', changed: true }, segment);
    }
    assert.deepEqual(lowerCasedAccountSegment('%40alice', isLowerWord), { value: 'alice', changed: false });
  });

  test('gives null for a segment that is no account one', () => {
    assert.equal(lowerCasedAccountSegment('Alice', isLowerWord), null);
    assert.equal(lowerCasedAccountSegment('@Al/ice', isLowerWord), null);
  });
});

describe('legacyRedirectLocation', () => {
  const SITE = { siteDomain: 'https://hive.blog/ignored/path' };

  test('puts an app path under the base path on the configured site, with the query', () => {
    assert.equal(legacyRedirectLocation({ path: '/@alice' }, '?a=1', SITE), 'https://hive.blog/@alice?a=1');
    assert.equal(
      legacyRedirectLocation({ path: '/@alice' }, '', { ...SITE, basePath: '/blog/' }),
      'https://hive.blog/blog/@alice'
    );
  });

  test('sends a relative Location without a usable site domain', () => {
    for (const siteDomain of [undefined, '', 'not a url']) {
      assert.equal(legacyRedirectLocation({ path: '/login' }, '', { siteDomain, basePath: '/blog' }), '/blog/login');
    }
  });

  test('resolves the other app at its absolute address or, given a path, on the site', () => {
    const target = { path: '/~witnesses', otherApp: 'https://wallet.hive.blog/' };
    assert.equal(legacyRedirectLocation(target, '', SITE), 'https://wallet.hive.blog/~witnesses');
    assert.equal(
      legacyRedirectLocation({ ...target, otherApp: 'https://example.com/wallet' }, '?q', SITE),
      'https://example.com/wallet/~witnesses?q'
    );
    assert.equal(legacyRedirectLocation({ ...target, otherApp: '/wallet' }, '', SITE), 'https://hive.blog/wallet/~witnesses');
    assert.equal(legacyRedirectLocation({ ...target, otherApp: '/wallet' }, '', {}), '/wallet/~witnesses');
  });

  test('gives no Location for an unsafe path or an unusable other-app address', () => {
    for (const path of ['//evil.example/@alice', '/%2F%2Fevil.example', '/\\evil.example']) {
      assert.equal(legacyRedirectLocation({ path }, '', SITE), null, path);
      assert.equal(legacyRedirectLocation({ path }, '', {}), null, path);
    }
    assert.equal(legacyRedirectLocation({ path: '/x' }, '', { basePath: '/' }), '/x');
    for (const otherApp of ['//evil.example', 'javascript:alert(1)', 'wallet', '']) {
      assert.equal(legacyRedirectLocation({ path: '/x', otherApp }, '', SITE), null, otherApp);
    }
  });
});
