import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { notificationHref } = await import('./notification-href.ts');

describe('notificationHref', () => {
  it('links an ordinary notification url as a path of this site', () => {
    assert.equal(notificationHref('@alice/a-post'), '/@alice/a-post');
    assert.equal(notificationHref('@alice/a-post#@bob/re-a-post'), '/@alice/a-post#@bob/re-a-post');
    assert.equal(notificationHref('@alice'), '/@alice');
  });

  it('shows a community url as its trending page', () => {
    assert.equal(notificationHref('c/hive-123/created'), '/trending/hive-123/created');
    assert.equal(notificationHref('c/hive-123'), '/trending/hive-123');
  });

  it('turns a url naming another host into "#"', () => {
    for (const url of ['/evil.example/x', '\\evil.example', '\\\\evil.example', '/\\evil.example', 'a b']) {
      assert.equal(notificationHref(url), '#', url);
    }
  });

  it('keeps a scheme-looking url a path of this site', () => {
    assert.equal(notificationHref('javascript:alert(1)'), '/javascript:alert(1)');
  });
});
