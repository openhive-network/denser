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
