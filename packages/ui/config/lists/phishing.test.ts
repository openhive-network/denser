import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isUrlWhitelisted } from './phishing.ts';

describe('isUrlWhitelisted', () => {
  it('accepts listed hosts and their subdomains in any case', () => {
    assert.equal(isUrlWhitelisted('https://hive.blog/@user'), true);
    assert.equal(isUrlWhitelisted('https://HIVE.BLOG/@user'), true);
    assert.equal(isUrlWhitelisted('https://www.peakd.com/'), true);
    assert.equal(isUrlWhitelisted('https://hive.blog./@user'), true);
  });

  it('rejects hosts that only contain a listed domain as text', () => {
    assert.equal(isUrlWhitelisted('https://hive.blog.evil.com/'), false);
    assert.equal(isUrlWhitelisted('https://hive.blog@evil.com/'), false);
    assert.equal(isUrlWhitelisted('https://claim-hive.blog/rewards'), false);
    assert.equal(isUrlWhitelisted('https://evil.com/?r=hive.blog'), false);
  });

  it('rejects relative and unparseable URLs', () => {
    assert.equal(isUrlWhitelisted('/@user'), false);
    assert.equal(isUrlWhitelisted('not a url'), false);
  });
});
