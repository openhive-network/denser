---
date: 2026-12-08
status: accepted
decision-makers: []
consulted: []
informed: []

id: DR-PENDING
proposed_by: claude
area: apps/security-headers
related_issues: [1835]
related_decisions: []
---

# Serve a no-script CSP baseline on every path and let the middleware replace it

## Context and Problem Statement

Both apps' `proxy.ts` matcher keeps the middleware, which sets the per-request nonce CSP, off build
assets and file-like paths. A missing name on such a path (`/trending/x.js`, `/_next/static/missing.js`)
is answered with the HTML not-found page, which only carried the next.config baseline
(`frame-ancestors 'self'`). That page ran its scripts with no script policy, and a client-side navigation
from it kept the visitor on the whole site in a document without one.

## Considered Options

* A strict baseline on every path (`packages/middleware/baseline-headers.js`): a CSP that runs no script,
  replaced by the nonce CSP wherever the middleware runs
* Narrowing the matcher to names that exist at build time (a generated list, since `public/auth/` and
  `public/smart-signer/` are filled at build time), or making a missing name under a skipped prefix
  answer without HTML

## Decision Outcome

Chosen option: **"A strict baseline on every path"**, because it holds for every path the matcher skips
now or later, and leaves the middleware the only place that decides the policy of pages that run script.
Decided at the issue's intake review.

The baseline CSP is `default-src 'self'; script-src 'none'` with the nonce CSP's style-src, font-src,
form-action and frame-ancestors, an img-src without the runtime-configured images host, and
`object-src 'none'; base-uri 'none'`. It has no connect-src or frame-src of its own, so `default-src 'self'`
governs those. It has no worker-src or child-src either, and under CSP Level 3 worker-src falls back to child-src,
then script-src, so workers started from a page under the baseline are refused by `script-src 'none'`. hb-auth's worker scripts (`/auth/worker.js`, `/auth/releasable-worker.js`) carry a
CSP of their own (`script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' data:`), set by a later
`headers()` entry that wins over the baseline's.

### Consequences

* Good, because no response of either app can be HTML that runs script without the nonce CSP: a
  not-found page on a skipped path renders without JS, and its links are full page loads.
* Bad, because the baseline must never reach a response next to the nonce CSP (browsers enforce both):
  the middleware has to keep replacing the header, and the fixture specs assert one CSP on a representative page of each app (/trending, the wallet's transfers page) and on missing names under every skipped pattern, not on every page.
* Bad, because anything served from a path the matcher skips that needs script (a new worker, an HTML
  file in `public/`) needs its own `headers()` CSP entry, as hb-auth's worker has; the baseline is fixed
  at build time, so it cannot name runtime-configured hosts such as the images endpoint.
