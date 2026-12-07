import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const PROXY = 'https://images.hive.blog';

// Node resolves neither the tsconfig path aliases nor an extensionless import: point `@ui/…` and
// `@/blog/…` at their TypeScript sources, and stand in for the modules that read the env or pull in
// the app's whole utility set, none of which the cross-post cases reach.
const UI_ALIAS = '@ui/';
const BLOG_ALIAS = '@/blog/';
const STUBS: Record<string, string> = {
  '@hive/ui/config/public-vars': `export const configuredImagesEndpoint = '${PROXY}';`,
  '@ui/lib/avatar-utils': `export const getUserAvatarUrl = (user, size) => 'avatar:' + user + ':' + size;`,
  '@/blog/lib/utils': [
    'export const extractPictureFromPostBody = () => [];',
    'export const extractUrlsFromJsonString = () => [];',
    'export const extractYouTubeVideoIds = () => [];'
  ].join('\n')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) {
      return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    }
    if (specifier.startsWith(UI_ALIAS)) {
      const source = new URL(`../../../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    if (specifier.startsWith(BLOG_ALIAS)) {
      const source = new URL(`../../../${specifier.slice(BLOG_ALIAS.length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    const fromTypeScript = context.parentURL?.endsWith('.ts');
    if (fromTypeScript && specifier.startsWith('./') && !specifier.endsWith('.ts')) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  }
});

const { find_first_img, findFirstVisibleCardImage, isCardGray } = await import('./card-image.ts');

type Post = Parameters<typeof find_first_img>[0];
type Card = Parameters<typeof findFirstVisibleCardImage>[0][number];

const COMPROMISED_AUTHOR = 'airdrop-notice';
const IMAGE_BLOCKED_AUTHOR = 'iamgod';
const ORIGINAL_IMAGE = 'https://files.peakd.com/original/photo.jpg';

function post(fields: Record<string, unknown>): Post {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a card reads few of an entry's fields
  return {
    author: 'cross-poster',
    permlink: 'cross-post',
    title: 'Cross post',
    body: 'This is a cross post of [@original/post](/@original/post).',
    depth: 0,
    json_metadata: { tags: ['cross-post'] },
    ...fields
  } as unknown as Post;
}

function crossPostOf(originalAuthor: string, stats?: { gray: boolean }): Post {
  return post({
    original_entry: post({ author: originalAuthor, json_metadata: { image: [ORIGINAL_IMAGE] }, stats })
  });
}

function card(entry: Post): Card {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a card reads few of an entry's fields
  return { ...entry, blacklists: [], cardImage: find_first_img(entry), summary: '' } as unknown as Card;
}

describe('find_first_img for a cross-post', () => {
  it("shows the original's image for an ordinary original", () => {
    const image = find_first_img(crossPostOf('original'));
    assert.match(image, new RegExp(`^${PROXY}/p/`));
    assert.equal(findFirstVisibleCardImage([card(crossPostOf('original'))]), image);
  });

  it('shows no image when the original is by a compromised account', () => {
    assert.equal(find_first_img(crossPostOf(COMPROMISED_AUTHOR)), '');
  });

  it('shows no image when the original is by an image-blocked account', () => {
    assert.equal(find_first_img(crossPostOf(IMAGE_BLOCKED_AUTHOR)), '');
  });

  it("keeps the cross-poster's own linked image, which does not come from the original", () => {
    const own = post({
      json_metadata: { tags: [], links: ['https://example.com/own.png)'] },
      original_entry: post({ author: COMPROMISED_AUTHOR, json_metadata: { image: [ORIGINAL_IMAGE] } })
    });
    assert.match(find_first_img(own), new RegExp(`^${PROXY}/p/`));
  });
});

describe('isCardGray', () => {
  it('grays a cross-post of a gray original, and leaves it out of the preloaded image', () => {
    const grayCrossPost = crossPostOf('original', { gray: true });
    assert.equal(isCardGray(card(grayCrossPost)), true);
    assert.equal(findFirstVisibleCardImage([card(grayCrossPost)]), '');
  });

  it('leaves an ordinary post and an ordinary cross-post ungrayed', () => {
    assert.equal(isCardGray(card(post({ stats: { gray: false } }))), false);
    assert.equal(isCardGray(card(crossPostOf('original', { gray: false }))), false);
  });
});
