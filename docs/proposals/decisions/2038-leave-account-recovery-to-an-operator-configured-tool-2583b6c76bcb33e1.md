---
status: proposed-not-admitted
id: none
related_issues: [2038]
---

<!-- aidev-proposal-source digest="2583b6c76bcb33e1" path="docs/decisions/0000-leave-account-recovery-to-an-operator-configured-tool.md" -->

# Proposed decision record (not admitted): leave-account-recovery-to-an-operator-configured-tool

This record was written by the implementer and **not admitted** to
`docs/decisions/`. It is retained here so the reasoning survives; it is not
a decision, carries no number, and no consumer of decision history reads it.

- Proposed path: `docs/decisions/0000-leave-account-recovery-to-an-operator-configured-tool.md`
- Issue: #2038
- Workflow: `2038-account-recovery-goes-to-an-e-s4dd8bf73-v1`
- Why it was not admitted: Significance, novelty and lasting consequence hold. The record commits denser to handling no owner keys for recovery and to delegating recovery to an operator-configured https tool, a new subsystem commitment no existing record covers. Accuracy fails only on the wording 'exactly the configured address': the delivered Location is the normalised URL.href, and Next's adapter may rewrite a same-host Location. A wording correction fixes this.; findings: claim 'with a 307 whose Location is exactly the configured address (no path, query or request host)' vs accountRecoveryUrl returns url.href (normalised); externalRedirectResponse puts that value into the Location without passing it through adapterLocation: The Location is the normalised URL (scheme and host lower-cased, a trailing '/' added to a bare origin), not the configured string itself. The middleware's own comment also says Next's proxy adapter turns a Location on the request's host back into a path.; correction round: correction_refused (an edit's text occurs 0 times in the record body; it must occur exactly once)

<!-- aidev-recovery {"approval": {}, "commits": [], "condition": "", "evidence": {}, "evidence_digest": "", "findings": ["with a 307 whose Location is exactly the configured address (no path, query or request host) \u2014 accountRecoveryUrl returns url.href (normalised); externalRedirectResponse puts that value into the Location without passing it through adapterLocation \u2014 The Location is the normalised URL (scheme and host lower-cased, a trailing '/' added to a bare origin), not the configured string itself. The middleware's own comment also says Next's proxy adapter turns a Location on the request's host back into a path."], "issue_iid": 2038, "kind": "substantive", "next_action": "none: a supported rejection is not retried; a later change that makes a real commitment writes its own record", "owner": {"announced_model": "", "handoff": [{"files": [".env.blog.example", ".env.wallet.example", "apps/blog/features/layouts/sidebar.tsx", "apps/blog/locales/ar/common_blog.json", "apps/blog/locales/en/common_blog.json", "apps/blog/locales/es/common_blog.json", "apps/blog/locales/fr/common_blog.json", "apps/blog/locales/it/common_blog.json", "apps/blog/locales/ja/common_blog.json", "apps/blog/locales/ko/common_blog.json", "apps/blog/locales/pl/common_blog.json", "apps/blog/locales/ru/common_blog.json", "apps/blog/locales/zh/common_blog.json", "apps/blog/playwright/tests/fixture/accountRecoveryLink.spec.ts", "apps/wallet/app/[param]/password/password-page.tsx", "apps/wallet/app/recovery_step_1/page.tsx", "apps/wallet/components/hooks/use-debounce.ts", "apps/wallet/lib/account-recovery-redirect.test.ts", "apps/wallet/lib/account-recovery-redirect.ts", "apps/wallet/lib/hive.ts", "apps/wallet/locales/en/common_wallet.json", "apps/wallet/locales/es/common_wallet.json", "apps/wallet/locales/fr/common_wallet.json", "apps/wallet/locales/it/common_wallet.json", "apps/wallet/locales/ja/common_wallet.json", "apps/wallet/locales/ko/common_wallet.json", "apps/wallet/locales/pl/common_wallet.json", "apps/wallet/locales/ru/common_wallet.json", "apps/wallet/locales/zh/common_wallet.json", "apps/wallet/playwright.fixture.config.ts", "apps/wallet/playwright/tests/fixture/accountRecovery.spec.ts", "apps/wallet/playwright/tests/fixture/i18nLayout.spec.ts", "apps/wallet/playwright/tests/support/accountRecovery.ts", "apps/wallet/proxy.ts", "docs/decisions/0000-leave-account-recovery-to-an-operator-configured-tool.md", "packages/middleware/lib/common.ts", "packages/ui/lib/account-recovery-url.test.ts", "packages/ui/lib/account-recovery-url.ts", "stack/integration/.env.example", "stack/integration/caddy/Caddyfile.routes"], "model": "claude-opus-5-5[1m]", "rationale": "The choice: Send account recovery to an external tool whose start page the operator sets in `REACT_APP_ACCOUNT_RECOVERY_URL`, and remove denser's own recovery page.\nRelevant alternatives: Finishing the wallet's own `/recovery_step_1` flow, which the issue rejects: a page that reads owner keys would share the wallet's origin with all of its code and dependencies, and it would have to take two parties through two deadlines. Putting the paths into #2027's `legacyRedirectLocation` table was also ruled out: it answers 308 and appends the query string, while the address is a setting that can change and browsers keep permanent redirects.\nWhy this choice fits: Owner keys are then typed only on the tool's own small origin, and condenser made the same move in March 2026. The Location is the href of the parsed setting and is never built from the request, as the #2027 open-redirect rules require. The blog sidebar, the password page and the wallet proxy share one parser, so the two apps cannot disagree on whether the setting is valid. It does not check what the configured address actually serves.\nWhat it commits the codebase to: denser has no recovery code: no owner-key fields, no recovery broadcasts, no recovery-account lookup. Recovery links appear and the three paths redirect only when the setting is a valid `https:` URL; otherwise there are no links and the paths are 404s. A recovery flow inside denser later would need a decision record that supersedes this one.", "session_id": "bb2cb586-daad-417a-a47f-b29e67c9d05c", "source": "ai_contribution attempt 1", "summary": "What was implemented: Account recovery now goes to an external tool whose address the operator sets in `REACT_APP_ACCOUNT_RECOVERY_URL`, and the wallet's own recovery page is gone. One function in `packages/ui/lib/account-recovery-url.ts` reads the setting for both apps and accepts only an absolute `https:` URL, with no default address:\n- **Blog sidebar:** the \"Stolen Account Recovery\" item appears only when the setting is valid. It reads the setting from the runtime env with `env()` and opens the tool in a new tab with `rel=\"noopener noreferrer\"`.\n- **Wallet password page:** the \"Recover Account\" link works the same way.\n- **Wallet redirects:** a new `externalRedirect` option in `createMiddleware`, placed after `legacyRedirect` and before CSP and locale handling, answers GET and HEAD of `/recovery_step_1`, `/recover_account_step_1` and `/recover_account_step_2` with a 307. The Location is exactly the configured address.\n- **Without the setting:** there is no link, and those three paths return 404.\n- **Removed:** `apps/wallet/app/recovery_step_1`, its `recovery_page` texts in every locale, `getOwnerHistory`, `use-debounce`, the page's entry in the i18n layout test, and `navigation.sidebar.not_available_yet`. No translation keys were added or changed.\n- **Config and integration stack:** the setting is in both `.env.*.example` files and `stack/integration/.env.example`, empty and with a warning to choose a trusted tool and give its start page. `stack/integration/compose.yml` pa", "transcripts": ["/home/syncad/aidev-sessions/denser-simple/workflow-state/agent-transcripts/2038-account-recovery-goes-to-an-e-s4dd8bf73-v1/ai_contribution.1.17/2038-account-recovery-goes-to-an-e-s4dd8bf73-v1-ai_contr", "/home/syncad/aidev-sessions/denser-simple/workflow-state/agent-transcripts/2038-account-recovery-goes-to-an-e-s4dd8bf73-v1/ai_contribution.1.17/bb2cb586-daad-417a-a47f-b29e67c9d05c.jsonl.gz"]}], "launch_model": "claude-opus-5-5", "model": "claude-opus-5-5[1m]", "model_source": "provider_reported", "observed_model": "claude-opus-5-5[1m]", "owner": "ai_contribution attempt 1", "reasoning_effort": "", "reasoning_effort_source": "", "requested_model": "claude-opus-5-5", "resolved_model": "", "runtime": "claude-code", "session_id": "bb2cb586-daad-417a-a47f-b29e67c9d05c", "submitted_by": "gandalf", "subscription_id": "petermenegay@gmail.com", "unavailable_reason": "", "workflow_id": "2038-account-recovery-goes-to-an-e-s4dd8bf73-v1"}, "predecessors": [], "project": "hive/denser", "proposed_path": "docs/decisions/0000-leave-account-recovery-to-an-operator-configured-tool.md", "publication_base": "7e5ae63df4c05976c00c600fd3e420b7bbce0e33", "reason": "Significance, novelty and lasting consequence hold. The record commits denser to handling no owner keys for recovery and to delegating recovery to an operator-configured https tool, a new subsystem commitment no existing record covers. Accuracy fails only on the wording 'exactly the configured address': the delivered Location is the normalised URL.href, and Next's adapter may rewrite a same-host Location. A wording correction fixes this.; findings: claim 'with a 307 whose Location is exactly the configured address (no path, query or request host)' vs accountRecoveryUrl returns url.href (normalised); externalRedirectResponse puts that value into the Location without passing it through adapterLocation: The Location is the normalised URL (scheme and host lower-cased, a trailing '/' added to a bare origin), not the configured string itself. The middleware's own comment also says Next's proxy adapter turns a Location on the request's host back into a path.; correction round: correction_refused (an edit's text occurs 0 times in the record body; it must occur exactly once)", "record_key": "leave-account-recovery-to-an-operator-configured-tool", "retained_digest": "325f969771faebea0f563a6832ca1149", "status": "rejected", "version": 1, "workflow_id": "2038-account-recovery-goes-to-an-e-s4dd8bf73-v1"} -->

## Recovery

- Kind: substantive rejection — a supported verdict declined the record; it is not retried
- Status: `rejected`
- Latest reason: Significance, novelty and lasting consequence hold. The record commits denser to handling no owner keys for recovery and to delegating recovery to an operator-configured https tool, a new subsystem commitment no existing record covers. Accuracy fails only on the wording 'exactly the configured address': the delivered Location is the normalised URL.href, and Next's adapter may rewrite a same-host Location. A wording correction fixes this.; findings: claim 'with a 307 whose Location is exactly the configured address (no path, query or request host)' vs accountRecoveryUrl returns url.href (normalised); externalRedirectResponse puts that value into the Location without passing it through adapterLocation: The Location is the normalised URL (scheme and host lower-cased, a trailing '/' added to a bare origin), not the configured string itself. The middleware's own comment also says Next's proxy adapter turns a Location on the request's host back into a path.; correction round: correction_refused (an edit's text occurs 0 times in the record body; it must occur exactly once)
- Next action: none: a supported rejection is not retried; a later change that makes a real commitment writes its own record
- Logical record: `leave-account-recovery-to-an-operator-configured-tool` in project `hive/denser`
- Retained text digest: `325f969771faebea0f563a6832ca1149`
- Source: issue #2038, workflow `2038-account-recovery-goes-to-an-e-s4dd8bf73-v1`, publication base `7e5ae63df4c0`
- Evidence identity: `not recorded`
- Owner: ai_contribution attempt 1 on `claude-opus-5-5[1m]` (claude-code)
- Finding: with a 307 whose Location is exactly the configured address (no path, query or request host) — accountRecoveryUrl returns url.href (normalised); externalRedirectResponse puts that value into the Location without passing it through adapterLocation — The Location is the normalised URL (scheme and host lower-cased, a trailing '/' added to a bare origin), not the configured string itself. The middleware's own comment also says Next's proxy adapter turns a Location on the request's host back into a path.

## Original record metadata

- date: 2026-12-21
- decision-makers: []
- consulted: []
- informed: []
- proposed_by: claude
- area: wallet/account-recovery
- related_issues: [2038, 2028, 2026]
- related_decisions: []

## Assessment findings

- Claim: with a 307 whose Location is exactly the configured address (no path, query or request host) — code path: accountRecoveryUrl returns url.href (normalised); externalRedirectResponse puts that value into the Location without passing it through adapterLocation — The Location is the normalised URL (scheme and host lower-cased, a trailing '/' added to a bare origin), not the configured string itself. The middleware's own comment also says Next's proxy adapter turns a Location on the request's host back into a path. (document-only)

## Correction round

- Outcome: correction_refused; applied: no; round 1 of 1
- Proposed by: ai_contribution attempt 1 on claude-opus-5-5[1m] (context: native_continuation)
- Original digest: `325f969771faebea0f563a6832ca1149`; corrected digest: `none`
- Supporting implementation identity: `c6c81633ca40cc68b03a23d40d4357d0`
- Final assessment: an edit's text occurs 0 times in the record body; it must occur exactly once
- Finding that justified the correction: with a 307 whose Location is exactly the configured address (no path, query or request host) — code path: accountRecoveryUrl returns url.href (normalised); externalRedirectResponse puts that value into the Location without passing it through adapterLocation — The Location is the normalised URL (scheme and host lower-cased, a trailing '/' added to a bare origin), not the configured string itself. The middleware's own comment also says Next's proxy adapter turns a Location on the request's host back into a path.

Edit 1 replaces:

```text
with a 307 whose Location is exactly the configured address (no path, query or request host).
```

with:

```text
with a 307 whose Location is the configured address as the parser normalises it (`URL.href`), with no path, query or host taken from the request (Next's proxy adapter may still turn a Location on the request's own host into a path).
```

## Original record text

# Leave account recovery to an external tool the operator configures; denser handles no owner keys for it

## Context and Problem Statement

Recovering a stolen Hive account needs owner keys: `recover_account` is signed with the new owner key and a
recent old one, and an owner key can replace every key of the account. The wallet's `/recovery_step_1`
followed condenser's old flow, which ended in an email to condenser's own server; denser had no such
endpoint, so the page could not complete a recovery, and the recovery links pointed at condenser paths
denser does not serve. A page inside denser that reads owner keys would share the wallet's origin with all
of its code and dependencies, and recovery involves a second party (the recovery account) and two
deadlines (24-hour request, 30-day old owner key) that a dedicated tool handles better.

## Considered Options

* Link and redirect to an external recovery tool whose start page the operator sets
  (`REACT_APP_ACCOUNT_RECOVERY_URL`), and run no recovery in denser
* Finish the wallet's own recovery flow (`/recovery_step_1` and the steps after it)

## Decision Outcome

Chosen option: **"Link and redirect to an external recovery tool the operator sets"**, because the code
that sees an owner key during recovery should be a small, single-purpose page on its own origin, out of
reach of a script flaw anywhere in denser; condenser made the same move in March 2026.

The setting counts only when it parses as an absolute `https:` URL (`packages/ui/lib/account-recovery-url.ts`,
the one parser the blog sidebar, the wallet password page and the wallet proxy share); there is no default
address. With it, the blog sidebar item and the password page's "Recover Account" link open it in a new tab
(`rel="noopener noreferrer"`), and the wallet answers GET/HEAD of `/recovery_step_1`,
`/recover_account_step_1` and `/recover_account_step_2` with a 307 whose Location is exactly the configured
address (no path, query or request host). Without it there is no link and those paths are 404s. The tool
is only linked or redirected to, never embedded.

### Consequences

* Good, because denser has no recovery code: no owner key fields, no `request_account_recovery` or
  `recover_account` broadcast, no recovery-account lookup.
* Good, because the tool can change without a denser release, and the redirect is temporary so browsers
  do not pin a former address.
* Bad, because recovery on a deployment depends on the operator choosing a trustworthy tool; denser
  cannot check what the configured address serves.
* Bad, because a recovery flow inside denser later needs a record superseding this one, and the links and
  redirects then move to it.
