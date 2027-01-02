import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { homePageCookieValue, homePagePathOfCookies, resolveHomePage } = await import('./home-page.ts');

describe('homePagePathOfCookies', () => {
  it('serves the feed the signed-in account chose', () => {
    assert.equal(homePagePathOfCookies(homePageCookieValue('alice', 'my-friends'), 'alice', true), '/@alice/feed');
    assert.equal(homePagePathOfCookies(homePageCookieValue('alice', 'for-you'), 'alice', true), '/for-you');
    assert.equal(homePagePathOfCookies(homePageCookieValue('alice', 'trending'), 'alice', true), '/trending');
  });

  it('serves Trending without a choice or without a signed-in account', () => {
    assert.equal(homePagePathOfCookies(undefined, 'alice', true), '/trending');
    assert.equal(homePagePathOfCookies('alice:my-friends', undefined, true), '/trending');
  });

  it("serves Trending on another account's choice", () => {
    assert.equal(homePagePathOfCookies('alice:my-friends', 'bob', true), '/trending');
  });

  it('serves Trending on For You while it is off', () => {
    assert.equal(homePagePathOfCookies('alice:for-you', 'alice', false), '/trending');
  });

  it('serves Trending on values the app does not write', () => {
    for (const [cookie, observer] of [
      ['alice:hot', 'alice'],
      ['alice', 'alice'],
      ['alice:my-friends:x', 'alice'],
      ['../api:my-friends', '../api'],
      ['Alice:my-friends', 'Alice'],
      [':my-friends', '']
    ]) {
      assert.equal(homePagePathOfCookies(cookie, observer, true), '/trending', cookie);
    }
  });
});

describe('resolveHomePage', () => {
  it('is Trending for preferences stored before the choice existed', () => {
    assert.equal(resolveHomePage(undefined, true), 'trending');
  });
});
