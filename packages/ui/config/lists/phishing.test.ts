import { describe, it } from 'mocha';
import { expect } from 'chai';
import { isUrlWhitelisted } from './phishing';

describe('isUrlWhitelisted', () => {
  it('accepts listed hosts and their subdomains in any case', () => {
    expect(isUrlWhitelisted('https://hive.blog/@user')).to.equal(true);
    expect(isUrlWhitelisted('https://HIVE.BLOG/@user')).to.equal(true);
    expect(isUrlWhitelisted('https://www.peakd.com/')).to.equal(true);
    expect(isUrlWhitelisted('https://hive.blog./@user')).to.equal(true);
  });

  it('rejects hosts that only contain a listed domain as text', () => {
    expect(isUrlWhitelisted('https://hive.blog.evil.com/')).to.equal(false);
    expect(isUrlWhitelisted('https://hive.blog@evil.com/')).to.equal(false);
    expect(isUrlWhitelisted('https://claim-hive.blog/rewards')).to.equal(false);
    expect(isUrlWhitelisted('https://evil.com/?r=hive.blog')).to.equal(false);
  });

  it('rejects relative and unparseable URLs', () => {
    expect(isUrlWhitelisted('/@user')).to.equal(false);
    expect(isUrlWhitelisted('not a url')).to.equal(false);
  });
});
