import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path aliases nor an extensionless import: point them at the
// TypeScript sources.
const SOURCES: [string, string][] = [
  ['@ui/', '../../../packages/ui/'],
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

const { walletLegacyRedirect } = await import('./legacy-url-redirects.ts');

const BLOG = 'https://hive.blog';
const withBlog = (path: string) => walletLegacyRedirect(path, { blogDomain: BLOG });

describe('walletLegacyRedirect', () => {
  it("sends /@user/settings, in any case, to the blog's", () => {
    for (const path of ['/@alice/settings', '/@Alice/settings', '/%40ALICE/settings']) {
      assert.deepEqual(withBlog(path), { path: '/@alice/settings', otherApp: BLOG }, path);
    }
  });

  it("sends the FAQ, terms and privacy pages to the blog's", () => {
    for (const path of ['/faq.html', '/tos.html', '/privacy.html']) {
      assert.deepEqual(withBlog(path), { path, otherApp: BLOG }, path);
    }
  });

  it('sends nothing to the blog without a blog domain', () => {
    for (const path of ['/faq.html', '/@alice/settings', '/@Alice/settings']) {
      assert.equal(walletLegacyRedirect(path, {}), null, path);
    }
  });

  it('lower-cases the account of a wallet page, keeping the rest', () => {
    assert.deepEqual(withBlog('/@Alice'), { path: '/@alice' });
    assert.deepEqual(withBlog('/%40Alice/transfers'), { path: '/@alice/transfers' });
  });

  it('leaves the wallet pages it serves alone and gives no redirect for an invalid account', () => {
    for (const path of ['/', '/~witnesses', '/@alice', '/@alice/transfers', '/@Bad_Name', '/@DID:LITE:Bob', '//evil.example/@User', '/%5Cevil.example/@User']) {
      assert.equal(withBlog(path), null, path);
    }
  });
});
