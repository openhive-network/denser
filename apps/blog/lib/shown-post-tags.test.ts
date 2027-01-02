import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { shownPostTags } = await import('./shown-post-tags.ts');

const post = (tags: unknown) => ({ category: 'hive-1', community: 'hive-1', json_metadata: { tags } });

describe('shownPostTags', () => {
  it('lists the tags without the category, the community and empty ones', () => {
    assert.deepEqual(shownPostTags(post(['hive-1', 'photo', '', 'art'])), ['photo', 'art']);
  });

  it('leaves out entries that are not text, as some apps wrote', () => {
    assert.deepEqual(shownPostTags(post(['photo', { value: 'test', display: 'test' }, null, 7, ['x']])), ['photo']);
  });

  it('lists a repeated tag once', () => {
    assert.deepEqual(shownPostTags(post(['photo', 'photo'])), ['photo']);
  });

  it('gives nothing for metadata without a list of tags', () => {
    for (const tags of [undefined, null, 'photo', { 0: 'photo' }]) assert.deepEqual(shownPostTags(post(tags)), []);
    assert.deepEqual(shownPostTags({ category: 'hive-1' }), []);
  });
});
