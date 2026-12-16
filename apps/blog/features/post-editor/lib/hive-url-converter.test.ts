import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { convertHiveUrlsInText, parseHiveBlogUrl } = await import('./hive-url-converter.ts');

describe('convertHiveUrlsInText', () => {
  it('keeps a bare homepage URL as the link text', () => {
    assert.equal(convertHiveUrlsInText('https://hive.blog').convertedText, '[https://hive.blog](/)');
    assert.equal(convertHiveUrlsInText('https://hive.blog/').convertedText, '[https://hive.blog/](/)');
    assert.equal(convertHiveUrlsInText('https://www.peakd.com').convertedText, '[https://www.peakd.com](/)');
  });

  it('keeps a homepage URL with a hash as the link text', () => {
    assert.equal(convertHiveUrlsInText('https://hive.blog/#top').convertedText, '[https://hive.blog/#top](/#top)');
  });

  it('keeps the homepage URL readable inside a pasted paragraph', () => {
    const result = convertHiveUrlsInText('Visit https://hive.blog and https://hive.blog/trending today');
    assert.equal(result.convertedText, 'Visit [https://hive.blog](/) and [/trending](/trending) today');
    assert.equal(result.conversionsCount, 2);
  });

  it('converts URLs with a path to relative links as before', () => {
    assert.equal(convertHiveUrlsInText('https://hive.blog/trending').convertedText, '[/trending](/trending)');
    assert.equal(
      convertHiveUrlsInText('https://peakd.com/hive-1/@alice/my-post').convertedText,
      '[/@alice/my-post](/@alice/my-post)'
    );
  });

  it('replaces only the URL of a markdown link to a homepage', () => {
    assert.equal(convertHiveUrlsInText('[Hive](https://hive.blog)').convertedText, '[Hive](/)');
  });

  it('leaves text without Hive URLs unchanged', () => {
    const result = convertHiveUrlsInText('see https://example.com/');
    assert.equal(result.convertedText, 'see https://example.com/');
    assert.equal(result.hadConversions, false);
  });
});

describe('parseHiveBlogUrl', () => {
  it('maps a homepage to the root path', () => {
    assert.equal(parseHiveBlogUrl('https://hive.blog')?.relativePath, '/');
  });

  it('rejects an unknown domain', () => {
    assert.equal(parseHiveBlogUrl('https://example.com/trending'), null);
  });
});
