import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance, type i18n } from 'i18next';
import { I18N_INTERPOLATION } from './i18n-interpolation.ts';
import { Trans } from './i18n-trans.ts';

const TRANSLATIONS = {
  authored_by: '(authored by <author>@{{author}}</author>)',
  cross_posted: '<author>{{author}}</author> cross-posted <original>@{{original}}</original>',
  bold_label: '<strong>{{label}}</strong>'
};

async function createI18n(): Promise<i18n> {
  const instance = createInstance();
  await instance.init({
    lng: 'en',
    resources: { en: { translation: TRANSLATIONS } },
    interpolation: I18N_INTERPOLATION,
    react: { transKeepBasicHtmlNodesFor: ['strong'] }
  });
  return instance;
}

function renderAuthoredBy(instance: i18n, author: string): string {
  return renderToStaticMarkup(
    createElement(Trans, {
      i18n: instance,
      i18nKey: 'authored_by',
      values: { author },
      components: { author: createElement('a', { href: '/@alice' }) }
    })
  );
}

/** The markup React gives for `nodes`, the output expected of a value shown as text. */
function markupOf(...nodes: ReactNode[]): string {
  return renderToStaticMarkup(createElement(Fragment, null, ...nodes));
}

describe('Trans', () => {
  it('renders an ordinary value inside its component', async () => {
    const instance = await createI18n();
    assert.equal(
      renderAuthoredBy(instance, 'alice'),
      markupOf('(authored by ', createElement('a', { href: '/@alice' }, '@alice'), ')')
    );
  });

  it('renders a value holding markup as that text, with no extra element', async () => {
    const instance = await createI18n();
    const author = '<strong>bold</strong><p>para</p><br/><i>it</i>';
    assert.equal(
      renderAuthoredBy(instance, author),
      markupOf('(authored by ', createElement('a', { href: '/@alice' }, `@${author}`), ')')
    );
  });

  it('renders a tag named like a component key as text, not one more instance of it', async () => {
    const instance = await createI18n();
    const author = '<author href="https://example.com">evil</author>';
    const markup = renderAuthoredBy(instance, author);
    assert.equal(markup, markupOf('(authored by ', createElement('a', { href: '/@alice' }, `@${author}`), ')'));
    assert.equal(markup.match(/<a /g)?.length, 1);
  });

  it('renders values of shapes that break the markup parser without throwing', async () => {
    const instance = await createI18n();
    for (const author of ['<0>', '</author><0/>', '<author><author>', '<>', '</>', '<author/>']) {
      assert.equal(
        renderAuthoredBy(instance, author),
        markupOf('(authored by ', createElement('a', { href: '/@alice' }, `@${author}`), ')'),
        author
      );
    }
  });

  it('renders &, / and quotes unchanged, entities included', async () => {
    const instance = await createI18n();
    for (const author of [`Tom & Jerry / "Co" 'op'`, 'a &amp; b &lt;c&gt; &#x2F;']) {
      assert.equal(
        renderAuthoredBy(instance, author),
        markupOf('(authored by ', createElement('a', { href: '/@alice' }, `@${author}`), ')'),
        author
      );
    }
  });

  it('escapes every value and keeps the tags of the translation', async () => {
    const instance = await createI18n();
    const markup = renderToStaticMarkup(
      createElement(Trans, {
        i18n: instance,
        i18nKey: 'cross_posted',
        values: { author: '<original>bob</original>', original: 'alice/a-post' },
        components: {
          author: createElement('a', { href: '/@bob' }),
          original: createElement('a', { href: '/@alice/a-post' })
        }
      })
    );
    assert.equal(
      markup,
      markupOf(
        createElement('a', { href: '/@bob' }, '<original>bob</original>'),
        ' cross-posted ',
        createElement('a', { href: '/@alice/a-post' }, '@alice/a-post')
      )
    );
  });

  it('keeps a basic HTML node of the translation and its value as text', async () => {
    const instance = await createI18n();
    const markup = renderToStaticMarkup(
      createElement(Trans, { i18n: instance, i18nKey: 'bold_label', values: { label: '<strong>x</strong> & y' } })
    );
    assert.equal(markup, markupOf(createElement('strong', null, '<strong>x</strong> & y')));
  });
});
