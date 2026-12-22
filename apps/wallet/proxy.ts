import { createMiddleware } from '@hive/middleware/lib/common';
import { cookieLanguages } from '@/wallet/i18n/settings';
import { walletLegacyRedirect } from '@/wallet/lib/legacy-url-redirects';
import { accountRecoveryRedirect } from '@/wallet/lib/account-recovery-redirect';

// Wallet middleware: no root redirect (stays at /), applies a per-request nonce CSP at runtime and
// renders a first visit in the browser's language. condenser wallet URLs denser serves elsewhere
// are redirected first (lib/legacy-url-redirects.ts), and the account recovery paths to the
// configured external recovery tool (lib/account-recovery-redirect.ts).
export const proxy = createMiddleware({
  legacyRedirect: (path) => walletLegacyRedirect(path, { blogDomain: process.env.REACT_APP_BLOG_DOMAIN }),
  externalRedirect: (path) => accountRecoveryRedirect(path, process.env.REACT_APP_ACCOUNT_RECOVERY_URL),
  locales: cookieLanguages,
  csp: {
    frameSrc: ["'self'"],
    // Google's accounts origin for its OAuth popup/iframe, while Google Drive sign-in is on
    frameGoogleSignIn: true,
    // Report violations to the wallet's own endpoint (report-uri is same-origin)
    reportUri: '/api/csp-report'
  }
});

// No middleware for build assets and public files: they need none of its headers. Paths
// with an @ (or %40) are account pages, whose names may end in what looks like a file
// extension. Next reads this statically, so it is a literal here and in the other app's proxy.ts.
export const config = {
  matcher: [
    // The root on its own: under a base path Next does not match `/wallet` (no trailing
    // slash) with the pattern below, and the root page needs the middleware's CSP too.
    '/',
    '/((?!_next/static/|_next/image|[^@%]*\\.(?:ico|png|jpe?g|gif|webp|avif|svg|woff2?|ttf|wasm|json|txt|map|js)$).*)'
  ]
};
