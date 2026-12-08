import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { RETURN_URL_CHECK_SCRIPT } from './google-drive-return-url.ts';

const SITE_ORIGIN = 'https://denser.example.com';

/** The check as the callback page's script defines it, run against a page of SITE_ORIGIN. */
function returnUrlCheck(): (url: unknown) => boolean {
  const context = vm.createContext({ URL, window: { location: { origin: SITE_ORIGIN } } });
  return vm.runInContext(`${RETURN_URL_CHECK_SCRIPT}; isValidReturnUrl`, context);
}

describe('the Google Drive callback return URL check', () => {
  const isValidReturnUrl = returnUrlCheck();

  it('follows a path of the site, with or without a query, and an absolute URL of the site', () => {
    for (const url of ['/', '/trending', '/@alice/posts?sort=new#top', '/wallet/@alice/transfers', `${SITE_ORIGIN}/hot`]) {
      assert.equal(isValidReturnUrl(url), true, url);
    }
  });

  it('refuses what a browser resolves to another host or to no origin', () => {
    const refused = [
      '//evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      '/\t/evil.example',
      ' //evil.example',
      'https://evil.example/',
      'https://denser.example.com.evil.example/',
      'http://denser.example.com/',
      'javascript:alert(1)',
      'data:text/html,x'
    ];
    for (const url of refused) {
      assert.equal(isValidReturnUrl(url), false, JSON.stringify(url));
    }
  });

  it('refuses a return value that is not text', () => {
    for (const value of [null, 42, { href: '/' }, ['/']]) {
      assert.equal(isValidReturnUrl(value), false, JSON.stringify(value));
    }
  });
});
