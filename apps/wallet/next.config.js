const path = require('path');
const { waxSignersZodCoreAlias } = require('@hive/smart-signer/wax-signers-zod');
const { BASELINE_SECURITY_HEADERS, HB_AUTH_WORKER_CSP_HEADER } = require('@hive/middleware/baseline-headers');

// Get basePath from environment variable at build time
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

// Note: Security headers (CSP, X-Content-Type-Options, etc.) are applied via middleware
// for runtime environment variable evaluation (packages/middleware/lib/csp.ts and
// apps/wallet/proxy.ts). headers() below sets a baseline on every path, for the ones the
// middleware matcher skips; see packages/middleware/baseline-headers.js.

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false, // Don't expose X-Powered-By: Next.js
  output: 'standalone',
  // basePath is set at build time from NEXT_PUBLIC_BASE_PATH env variable
  // This allows building separate images for root (/) and subdirectory (/wallet) deployments
  basePath: basePath,
  // assetPrefix must match basePath for proper asset serving
  assetPrefix: basePath,
  outputFileTracingRoot: path.join(__dirname, '../..'),
  // Inlined at build time: shared code picks app-specific defaults (e.g. the safe-storage
  // unlock time) from this, since blog and wallet can share one SITE_DOMAIN.
  env: { DENSER_APP: 'wallet' },
  // next dev serves its dev resources (/_next/hmr) only to these hosts. AIDEV's dev
  // stack hands out http://127.0.0.1:<port>, `aidev session devstack open` forwards it
  // to http://localhost:<port>, and any other host it is opened at is named in
  // DENSER_DEV_ALLOWED_ORIGINS (comma- or space-separated). No effect on builds.
  allowedDevOrigins: [
    '127.0.0.1',
    'localhost',
    ...(process.env.DENSER_DEV_ALLOWED_ORIGINS ?? '').split(/[\s,]+/).filter(Boolean)
  ],
  turbopack: {
    root: path.join(__dirname, '../..'),
    // wax, beekeeper and hb-auth import their emscripten .wasm dynamically
    rules: { '*.wasm': { type: 'asset' } },
    resolveAlias: {
      fs: { browser: './empty.js' },
      module: { browser: './empty.js' },
      ...waxSignersZodCoreAlias(__dirname)
    }
  },
  transpilePackages: [
    '@hive/common-hiveio-packages',
    '@hive/smart-signer',
    '@hive/ui',
    '@hive/transaction',
    '@hive/middleware',
  ],
  async rewrites() {
    return [
      // Rewrite requests that incorrectly include /public in the path
      // This handles cases where something is adding /public to static file paths
      {
        source: '/public/:path*',
        destination: '/:path*',
      },
    ];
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
            value: 'application/javascript; charset=utf-8',
          },
          // Revalidated on every use (a 304 while unchanged). no-store bought nothing more:
          // the worker is public code and hb-auth keeps keys in IndexedDB.
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          }
        ]
      },
      // hb-auth's dist/assets: Vite output named by content hash (worker.js refers to it).
      {
        source: '/auth/assets/:file*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          }
        ]
      }
    ];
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
