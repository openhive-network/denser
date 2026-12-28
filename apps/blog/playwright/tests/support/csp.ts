import type { APIResponse, Page } from '@playwright/test';

/**
 * Helpers for the nonce-based Content-Security-Policy the proxy sets on every page
 * (packages/middleware/lib/csp.ts), shared by the blog's and the wallet's fixture specs.
 */

declare global {
  interface Window {
    __reportCspViolation?: (text: string) => void;
  }
}

/** Chromium's console wording for a blocked resource, inline script or eval. */
const CSP_CONSOLE_MESSAGE = /Content Security Policy/i;

/**
 * Records every CSP violation in `page`: `securitypolicyviolation` events of every document it
 * loads, and Chromium's console errors about the policy. Returns the (live) list of descriptions.
 */
export const recordCspViolations = async (page: Page): Promise<string[]> => {
  const violations: string[] = [];
  await page.exposeBinding('__reportCspViolation', (_source, text: string) => {
    violations.push(text);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__reportCspViolation?.(
        `[event] ${event.effectiveDirective} blocked ${event.blockedURI || 'inline'} ` +
          `(${event.sourceFile}:${event.lineNumber}) on ${event.documentURI}`
      );
    });
  });
  page.on('console', (msg) => {
    if (CSP_CONSOLE_MESSAGE.test(msg.text())) violations.push(`[console] ${msg.text()}`);
  });
  return violations;
};

/**
 * The headers next.config.js sets on every path (packages/middleware/baseline-headers.js), by
 * lower-case name: what a response the middleware does not run on (public files, build assets,
 * file-like 404s) carries. Its CSP runs no script. The middleware replaces them on pages.
 */
export const BASELINE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'SAMEORIGIN',
  'content-security-policy':
    "default-src 'self'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    "font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
};

/** The CSP next.config.js serves hb-auth's worker scripts (/auth/worker.js, /auth/releasable-worker.js) with. */
export const HB_AUTH_WORKER_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' data:; object-src 'none'; " +
  "base-uri 'none'; frame-ancestors 'self'";

/** The CSP next.config.js serves the bundled Web Workers' scripts (the code highlighter's) with. */
export const BUNDLED_WORKER_CSP =
  "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";

/**
 * Missing names under every path pattern proxy.ts's matcher leaves out of the middleware (each
 * file extension, /_next/static/ and /_next/image): the app answers each with a 404, its not-found
 * page but for /_next/static/ in a production build (plain text), with the baseline headers. The extensions sit under /api, where no page route reads data for them.
 */
export const MISSING_NAMES_THE_MIDDLEWARE_SKIPS: readonly string[] = [
  ...['ico', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'woff', 'woff2', 'ttf', 'wasm', 'json', 'txt', 'map', 'js'].map(
    (extension) => `/api/missing.${extension}`
  ),
  '/_next/static/missing.js',
  '/_next/imagex'
];

/** The baseline headers `headers` (a response's, by lower-case name) carry, for comparing with BASELINE_SECURITY_HEADERS. */
export const baselineHeadersOf = (headers: Record<string, string>): Record<string, string | undefined> =>
  Object.fromEntries(Object.keys(BASELINE_SECURITY_HEADERS).map((name) => [name, headers[name]]));

/** The policy a page response enforces; fails the test when there is none. */
export const cspOf = (response: APIResponse): string => {
  const policy = response.headers()['content-security-policy'];
  if (!policy) throw new Error(`${response.url()} has no Content-Security-Policy header`);
  return policy;
};

/** The source list of `policy`'s script-src directive. */
export const scriptSrcOf = (policy: string): string[] =>
  policy
    .split(';')
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === 'script-src')
    ?.slice(1) ?? [];

/** The nonce `policy` allows scripts with, or undefined. */
export const nonceOf = (policy: string): string | undefined =>
  scriptSrcOf(policy)
    .map((source) => /^'nonce-(.+)'$/.exec(source)?.[1])
    .find(Boolean);

/** The opening <script> tags of `html` that do not carry `nonce`: the policy blocks them. */
export const scriptTagsWithoutNonce = (html: string, nonce: string): string[] =>
  [...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag).filter((tag) => !tag.includes(`nonce="${nonce}"`));

/**
 * Whether `policy` lets a document run only scripts with a nonce, or none at all: what every HTML
 * answer of the apps has to carry.
 */
export const allowsOnlyNoncedOrNoScript = (policy: string): boolean => {
  const scriptSrc = scriptSrcOf(policy);
  return Boolean(nonceOf(policy)) || (scriptSrc.length === 1 && scriptSrc[0] === "'none'");
};

/** How many Content-Security-Policy headers `response` has: a browser enforces each of them. */
export const cspHeaderCount = (response: APIResponse): number =>
  response.headersArray().filter(({ name }) => name.toLowerCase() === 'content-security-policy').length;

/**
 * Records the CSP of every document `page`'s main frame loads, in order. A client-side navigation
 * loads none: its page keeps the policy of the document it started in.
 */
export const recordDocumentPolicies = (page: Page): { url: string; policy?: string }[] => {
  const documents: { url: string; policy?: string }[] = [];
  page.on('response', (response) => {
    const request = response.request();
    const isRedirect = response.status() >= 300 && response.status() < 400;
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame() || isRedirect) return;
    documents.push({ url: response.url(), policy: response.headers()['content-security-policy'] });
  });
  return documents;
};
