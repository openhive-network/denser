import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path aliases nor an extensionless import: point them at the
// TypeScript sources.
const SOURCES: [string, string][] = [
  ['@/blog/', '../'],
  ['@ui/', '../../../packages/ui/'],
  ['@transaction/', '../../../packages/transaction/'],
  ['@hive/middleware/', '../../../packages/middleware/']
];
registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = SOURCES.find(([prefix]) => specifier.startsWith(prefix));
    if (alias) {
      const source = new URL(`${alias[1]}${specifier.slice(alias[0].length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  }
});

const { blogLegacyRedirect } = await import('./legacy-url-redirects.ts');

const NO_WALLET = {};
const redirectOf = (path: string, config: { walletEndpoint?: string } = NO_WALLET) => blogLegacyRedirect(path, config);

describe('blogLegacyRedirect', () => {
  it("sends condenser's /@user/blog to the profile, also for %40 and mixed case", () => {
    for (const path of ['/@alice/blog', '/%40alice/blog', '/@Alice/blog']) {
      assert.deepEqual(redirectOf(path), { path: '/@alice' }, path);
    }
  });

  it('lower-cases the account of a profile, tab or post path, keeping the rest', () => {
    assert.deepEqual(redirectOf('/@Alice'), { path: '/@alice' });
    assert.deepEqual(redirectOf('/%40ALICE/posts'), { path: '/@alice/posts' });
    assert.deepEqual(redirectOf('/@Alice/My-Post'), { path: '/@alice/My-Post' });
    assert.deepEqual(redirectOf('/@DID:LITE:Bob'), { path: '/@did:lite:bob' });
  });

  it('lower-cases the category and account of a post path, not its permlink', () => {
    assert.deepEqual(redirectOf('/Hive-1/@alice/Post'), { path: '/hive-1/@alice/Post' });
    assert.deepEqual(redirectOf('/hive-1/@Alice/post'), { path: '/hive-1/@alice/post' });
  });

  it('lower-cases the tag of a sorted feed and sends /recent to /created', () => {
    for (const sort of ['trending', 'hot', 'created', 'payout', 'muted']) {
      assert.deepEqual(redirectOf(`/${sort}/Hive`), { path: `/${sort}/hive` }, sort);
    }
    assert.deepEqual(redirectOf('/recent'), { path: '/created' });
    assert.deepEqual(redirectOf('/recent/hive'), { path: '/created/hive' });
    assert.deepEqual(redirectOf('/recent/Hive'), { path: '/created/hive' });
  });

  it('sends /login.html to /login', () => {
    assert.deepEqual(redirectOf('/login.html'), { path: '/login' });
  });

  it("sends /~witnesses to the wallet's only when a wallet endpoint is set", () => {
    assert.equal(redirectOf('/~witnesses'), null);
    assert.deepEqual(redirectOf('/~witnesses', { walletEndpoint: '/wallet' }), {
      path: '/~witnesses',
      otherApp: '/wallet'
    });
  });

  it('leaves URLs the blog already serves alone', () => {
    for (const path of ['/', '/trending', '/trending/hive', '/@alice', '/@alice/posts', '/hive-1/@alice/post', '/@alice/My-Post', '/roles/Hive', '/faq.html']) {
      assert.equal(redirectOf(path), null, path);
    }
  });

  it('gives no redirect for a name that is invalid once lower-cased, or an empty segment', () => {
    for (const path of [
      '/@Bad_Name',
      '/@Ab',
      '/@DID:Other:bob',
      '/Bad.Tag/@alice/post',
      '/trending/Bad.Tag',
      '/recent/Bad.Tag',
      '//evil.example/@User',
      '/\\evil.example/@User/post',
      '/%2F%2Fevil.example/@User/post',
      '/%5Cevil.example/@User/post',
      '/@User/'
    ]) {
      assert.equal(redirectOf(path), null, path);
    }
  });
});
