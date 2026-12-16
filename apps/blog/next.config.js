const path = require('path');
const { waxSignersZodCoreAlias } = require('@hive/smart-signer/wax-signers-zod');
const {
  BASELINE_SECURITY_HEADERS,
  BUNDLED_WORKER_CSP_HEADER,
  BUNDLED_WORKER_REQUEST,
  HB_AUTH_WORKER_CSP_HEADER
} = require('@hive/middleware/baseline-headers');

// Support serving from subdirectory like /blog
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

// Note: Security headers (CSP, X-Content-Type-Options, etc.) are applied via middleware
// for runtime environment variable evaluation (packages/middleware/lib/csp.ts and
// apps/blog/proxy.ts). headers() below sets a baseline on every path, for the ones the
// middleware matcher skips; see packages/middleware/baseline-headers.js.

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false, // Don't expose X-Powered-By: Next.js
  compress: false, // Nginx handles compression; disabling avoids zlib memory retention (denser#886)
  output: 'standalone',
  basePath: basePath,
  assetPrefix: basePath,
  outputFileTracingRoot: path.join(__dirname, '../..'),
  // Inlined at build time: shared code picks app-specific defaults (e.g. the safe-storage
  // unlock time) from this, since blog and wallet can share one SITE_DOMAIN.
  env: { DENSER_APP: 'blog' },
  // next dev serves its dev resources (/_next/hmr) only to these hosts. AIDEV's dev
  // stack hands out http://127.0.0.1:<port>, `aidev session devstack open` forwards it
  // to http://localhost:<port>, and any other host it is opened at is named in
  // DENSER_DEV_ALLOWED_ORIGINS (comma- or space-separated). No effect on builds.
  allowedDevOrigins: [
    '127.0.0.1',
    'localhost',
    ...(process.env.DENSER_DEV_ALLOWED_ORIGINS ?? '').split(/[\s,]+/).filter(Boolean)
  ],
  // Metadata blocks for every user agent, so title/og/twitter tags are always in the
  // server <head>. Next otherwise streams it to non-bots, and whenever generateMetadata
  // resolves after the shell flushes the tags land in <body>, where link-preview
  // fetchers outside Next's bot list (Telegram, Mastodon, Signal...) never read them.
  htmlLimitedBots: /.*/,
  turbopack: {
    root: path.join(__dirname, '../..'),
    // wax, beekeeper and hb-auth import their emscripten .wasm dynamically
    rules: { '*.wasm': { type: 'asset' } },
    resolveAlias: {
      fs: { browser: './empty.js' },
      module: { browser: './empty.js' },
      // The Matrix chat client runs without crypto: its lazy rust-crypto import (initRustCrypto,
      // never called) would otherwise emit the 7.8 MB wasm
      '@matrix-org/matrix-sdk-crypto-wasm': './empty.js',
      ...waxSignersZodCoreAlias(__dirname)
    }
  },
  // Worker files need specific headers (the full security headers are applied via middleware)
  async headers() {
    return [
      {
        source: '/:path*',
        headers: BASELINE_SECURITY_HEADERS
      },
      {
        source: '/auth/:file(worker\\.js|releasable-worker\\.js)',
        headers: [
          HB_AUTH_WORKER_CSP_HEADER,
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8'
          },
          // Revalidated on every use (a 304 while unchanged). no-store bought nothing more:
          // the worker is public code and hb-auth keeps keys in IndexedDB.
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate'
          }
        ]
      },
      // The code highlighter's Web Worker (@hive/renderer), a bundle entry under /_next/static.
      {
        source: '/_next/static/:path*',
        has: [BUNDLED_WORKER_REQUEST],
        headers: [BUNDLED_WORKER_CSP_HEADER]
      },
      // hb-auth's dist/assets: Vite output named by content hash (worker.js refers to it).
      {
        source: '/auth/assets/:file*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable'
          }
        ]
      }
    ];
  },
  transpilePackages: [
    '@hive/common-hiveio-packages',
    '@hive/lite-account',
    '@hive/smart-signer',
    '@hive/ui',
    '@hive/transaction',
    '@hive/renderer',
    '@hive/middleware'
  ],

  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [
        {
          source: '/.well-known/openid-configuration',
          destination: '/api/oidc/.well-known/openid-configuration'
        },
        {
          source: '/oidc/:path*',
          destination: '/api/oidc/:path*'
        },
        // Strip /public from paths to handle auth worker and other assets
        {
          source: '/public/:path*',
          destination: '/:path*',
        }
      ],
      // Fallback rewrites run after all pages and dynamic routes.
      // This routes /@user/permlink to the resolve-post API (which redirects
      // to the canonical /category/@author/permlink URL) without a catch-all
      // [param]/[p2]/route.ts that would intercept _next/* internal paths.
      fallback: [
        {
          source: '/:user((?:@|%40)[^/]+)/:permlink([^/]+)',
          destination: '/api/resolve-post/:user/:permlink',
        }
      ],
    };
  }
};

const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true'
});

// Sentry configuration - always included so builds are identical regardless of env vars.
// Sentry is enabled/disabled at runtime based on REACT_APP_SENTRY_DSN in instrumentation.ts
const { withSentryConfig } = require('@sentry/nextjs');

module.exports = withSentryConfig(withBundleAnalyzer(nextConfig), {
  // Disable source map upload - env vars not available at build time
  // Sentry is enabled/disabled at runtime based on REACT_APP_SENTRY_DSN in instrumentation.ts
  sourcemaps: {
    disable: true,
  },

  // With Turbopack this hook defaults on and, sourcemaps disabled or not, injects
  // debug IDs into every .js under distDir, following .next/node_modules symlinks
  // into the workspace node_modules: the next build then bundles those rewritten
  // sources, so the client JS depended on whether a build had run before.
  useRunAfterProductionCompileHook: false,

  silent: true,

  webpack: {
    // Tree-shaking options for reducing bundle size
    treeshake: {
      removeDebugLogging: true,
    },
  },
});
