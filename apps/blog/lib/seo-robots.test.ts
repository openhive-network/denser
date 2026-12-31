import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { buildRobots } = await import('./seo-robots.ts');

describe('buildRobots', () => {
  it('disallows everything, with no sitemap, while indexing is off', () => {
    assert.deepEqual(buildRobots({ allowIndexing: false, siteUrl: 'https://hive.blog', basePath: '' }), {
      rules: { userAgent: '*', disallow: '/' }
    });
  });

  it('allows public pages, disallows the user-specific ones, /api/ and comment-sort variants, and points at the sitemap', () => {
    const robots = buildRobots({ allowIndexing: true, siteUrl: 'https://hive.blog/', basePath: '' });
    assert.equal(robots.sitemap, 'https://hive.blog/sitemap.xml');
    assert.ok(!Array.isArray(robots.rules));
    assert.equal(robots.rules.allow, '/');
    const disallow = robots.rules.disallow;
    assert.ok(Array.isArray(disallow));
    const pages = [
      '/@*/feed',
      '/@*/communities',
      '/@*/settings',
      '/@*/notifications',
      '/trending/my',
      '/hot/my',
      '/created/my',
      '/payout/my',
      '/muted/my',
      '/search',
      '/submit.html',
      '/login'
    ];
    // Whole paths only: a bare `/search` prefix would also block /searchx.
    const pageRules = pages.flatMap((page) => [`${page}$`, `${page}?`]);
    assert.deepEqual([...disallow].sort(), [...pageRules, '/api/', '/*?sort=', '/*&sort='].sort());
  });

  it('puts the base path in front of every rule and in the sitemap URL', () => {
    const robots = buildRobots({
      allowIndexing: true,
      siteUrl: 'https://example.org/blog',
      basePath: '/blog'
    });
    assert.equal(robots.sitemap, 'https://example.org/blog/sitemap.xml');
    assert.ok(!Array.isArray(robots.rules));
    assert.equal(robots.rules.allow, '/blog/');
    const disallow = robots.rules.disallow;
    assert.ok(Array.isArray(disallow));
    for (const rule of ['/blog/api/', '/blog/*?sort=', '/blog/*&sort=']) {
      assert.ok(disallow.includes(rule), `disallows ${rule}`);
    }
    assert.ok(disallow.every((rule) => rule.startsWith('/blog/')));
  });
});
