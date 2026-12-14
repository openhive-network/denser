const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getLeaves } = require('./translation-validator');
const { compareLocale } = require('./check-blog-translations');

const reference = getLeaves({
  navigation: { main_nav_bar: { create_post: 'Create Post' }, sidebar: { faq: 'FAQ' } },
  submit_page: { preview_placeholder: 'Start typing to see a preview of your post' },
  communities: { mod: 'Moderator' }
});

test('a label left in English is reported in Polish; a Polish word spelled like English is not', () => {
  const pl = getLeaves({
    navigation: { main_nav_bar: { create_post: 'Create Post' }, sidebar: { faq: 'FAQ' } },
    submit_page: { preview_placeholder: 'Zacznij pisać, aby zobaczyć podgląd posta' },
    communities: { mod: 'Moderator' }
  });
  assert.deepEqual(compareLocale(reference, pl, 'pl'), {
    missing: [],
    extra: [],
    placeholders: [],
    untranslated: ['navigation.main_nav_bar.create_post']
  });
});

test('a short label left in English is reported in a locale without a review, as is a sentence', () => {
  const es = getLeaves({
    navigation: { main_nav_bar: { create_post: 'Create Post' }, sidebar: { faq: 'FAQ' } },
    submit_page: { preview_placeholder: 'Start typing to see a preview of your post' },
    communities: { mod: 'Moderator' }
  });
  assert.deepEqual(compareLocale(reference, es, 'es').untranslated, [
    'navigation.main_nav_bar.create_post',
    'submit_page.preview_placeholder',
    'communities.mod'
  ]);
});

test('an Arabic one or two form may leave out {{count}}; a Russian one form, which also covers 21, may not', () => {
  const votes = getLeaves({ votes_count_one: '{{count}} vote', votes_count_other: '{{count}} votes' });
  const ar = getLeaves({
    votes_count_zero: '{{count}} صوت',
    votes_count_one: 'صوت واحد',
    votes_count_two: 'صوتان',
    votes_count_few: '{{count}} أصوات',
    votes_count_many: 'صوتًا',
    votes_count_other: '{{count}} صوت'
  });
  assert.deepEqual(compareLocale(votes, ar, 'ar').placeholders, [
    'votes_count_many: expected [{{count}}], got []'
  ]);
  const ru = getLeaves({
    votes_count_one: 'голос',
    votes_count_few: '{{count}} голоса',
    votes_count_many: '{{count}} голосов',
    votes_count_other: '{{count}} голоса'
  });
  assert.deepEqual(compareLocale(votes, ru, 'ru').placeholders, ['votes_count_one: expected [{{count}}], got []']);
});
