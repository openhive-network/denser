import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { sitePath } = await import('./site-path.ts');

describe('sitePath', () => {
  it('keeps a path of this site', () => {
    assert.equal(sitePath('/hive-1/@alice/a-post#@bob/re-a-post'), '/hive-1/@alice/a-post#@bob/re-a-post');
  });

  it('turns any other target into "#"', () => {
    for (const url of [
      'https://evil.example/x',
      '//evil.example/x',
      '/\\evil.example/x',
      '/ x',
      'javascript:alert(1)',
      '@alice/a-post',
      '',
      undefined,
      null,
      42
    ]) {
      assert.equal(sitePath(url), '#', String(url));
    }
  });
});
