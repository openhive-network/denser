import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor an extensionless import: point `@ui/…` at the
// package's TypeScript source and give the package's relative imports their `.ts`.
const UI_ALIAS = '@ui/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(UI_ALIAS)) {
      const source = new URL(`../../../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    const inUi = context.parentURL?.includes('/packages/ui/');
    if (inUi && specifier.startsWith('./') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  }
});

const { translateNotificationMessage } = await import('./notification-message.ts');

const TRANSLATIONS: Record<string, string> = {
  'user_profile.notifications_tab.voted_on_your_post': '@{{username}} voted on your post ({{amount}})',
  'pl:user_profile.notifications_tab.voted_on_your_post': '@{{username}} zagłosował na Twój post ({{amount}})',
  'user_profile.notifications_tab.mentioned_you': '@{{username}} mentioned you',
  'user_profile.notifications_tab.mentioned_you_and_others': '@{{username}} mentioned you and {{others}} others',
  'user_profile.notifications_tab.subscribed_to': '@{{username}} subscribed to {{community}}',
  'user_profile.notifications_tab.followed_you': '@{{username}}さんがあなたをフォローしました'
};

function fakeTIn(lang: string) {
  return (key: string, options: Record<string, string>): string =>
    (TRANSLATIONS[`${lang}:${key}`] ?? TRANSLATIONS[key]).replace(/\{\{(\w+)\}\}/g, (_, name: string) => options[name]);
}

const fakeT = fakeTIn('en');

describe('translateNotificationMessage', () => {
  it('splits the translation around the source account', () => {
    assert.deepEqual(translateNotificationMessage(' mentioned you', fakeT, 'en'), { before: '', after: ' mentioned you' });
  });

  it('tells a plain mention from one with others', () => {
    assert.deepEqual(translateNotificationMessage(' mentioned you and 12 others', fakeT, 'en'), {
      before: '',
      after: ' mentioned you and 12 others'
    });
  });

  it('formats the vote amount in the locale', () => {
    assert.deepEqual(translateNotificationMessage(' voted on your post ($0.22)', fakeT, 'en'), {
      before: '',
      after: ' voted on your post ($0.22)'
    });
    assert.deepEqual(translateNotificationMessage(' voted on your post ($0.22)', fakeTIn('pl'), 'pl'), {
      before: '',
      after: ' zagłosował na Twój post (0,22\u00a0$)'
    });
  });

  it('shows a vote amount that is not in dollars as hivemind wrote it', () => {
    assert.deepEqual(translateNotificationMessage(' voted on your post (0.22 HBD)', fakeTIn('pl'), 'pl'), {
      before: '',
      after: ' zagłosował na Twój post (0.22 HBD)'
    });
  });

  it('passes the community name through', () => {
    assert.deepEqual(translateNotificationMessage(' subscribed to Photography Lovers', fakeT, 'en'), {
      before: '',
      after: ' subscribed to Photography Lovers'
    });
  });

  it('keeps text glued to the account', () => {
    assert.deepEqual(translateNotificationMessage(' followed you', fakeT, 'en'), {
      before: '',
      after: 'さんがあなたをフォローしました'
    });
  });

  it('returns null for wording it does not know', () => {
    assert.equal(translateNotificationMessage(' flagged a post - Stolen images', fakeT, 'en'), null);
    assert.equal(translateNotificationMessage(' mentioned you and 1 other', fakeT, 'en'), null);
  });
});
