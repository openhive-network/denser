/**
 * Security headers for every response, for next.config.js headers(): they reach the paths
 * the apps' proxy.ts matcher skips (public files, and file-like 404s such as /trending/x.js),
 * which get no headers from the middleware. Next applies headers() before the middleware, so
 * on the paths the middleware runs on its values (SECURITY_HEADERS and the nonce CSP in
 * lib/csp.ts) replace these: browsers enforce every CSP a response has, so this one must never
 * reach a page next to the nonce CSP.
 *
 * The CSP runs no script. A skipped path that answers HTML (the not-found page) then renders
 * without JS: its links are full page loads, each with the nonce CSP, instead of client-side
 * navigations that would keep this document's policy. The non-script directives follow the
 * nonce CSP's, so that page still renders styled; the images host is left out, as it is set at
 * runtime and these headers are fixed at build time.
 *
 * The integration stack's caddy serves public/auth, public/smart-signer and /_next/static itself
 * in follow mode and sends copies of these values (stack/integration/caddy/Caddyfile.static.releases); change
 * them there too.
 */
const BASELINE_CSP = [
  "default-src 'self'",
  "script-src 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

const BASELINE_SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Content-Security-Policy', value: BASELINE_CSP }
];

/**
 * The CSP of hb-auth's worker scripts (public/auth/worker.js, releasable-worker.js), in place of
 * the baseline's (a later headers() entry for the same key wins): a worker runs under the policy
 * its script is served with. It loads its modules and beekeeper's WebAssembly from the site, and
 * fetches a data: URL on the way (without data: in connect-src no wallet unlocks).
 */
const HB_AUTH_WORKER_CSP_HEADER = {
  key: 'Content-Security-Policy',
  value: [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "connect-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'"
  ].join('; ')
};

/**
 * The CSP of the app's own Web Workers, bundled under /_next/static (the blog's code highlighter),
 * in place of the baseline's: a worker runs under the policy its script is served with, and loads
 * its chunks from the site with importScripts. Given only to a request the browser makes for a
 * worker script (BUNDLED_WORKER_REQUEST, `Sec-Fetch-Dest: worker`), so the HTML not-found page
 * that a missing name under /_next/static answers to a navigation keeps the no-script baseline.
 */
const BUNDLED_WORKER_CSP_HEADER = {
  key: 'Content-Security-Policy',
  value: ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'self'"].join(
    '; '
  )
};

/** The headers() `has` condition of a browser's request for a worker script. */
const BUNDLED_WORKER_REQUEST = { type: 'header', key: 'sec-fetch-dest', value: 'worker' };

module.exports = {
  BASELINE_SECURITY_HEADERS,
  HB_AUTH_WORKER_CSP_HEADER,
  BUNDLED_WORKER_CSP_HEADER,
  BUNDLED_WORKER_REQUEST
};
