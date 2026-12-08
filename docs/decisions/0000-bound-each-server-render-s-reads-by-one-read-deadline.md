---
date: 2026-12-08
status: accepted
decision-makers: []
consulted: []
informed: []

id: DR-PENDING
proposed_by: claude
area: blog/ssr-data-fetching
related_issues: [1846, 1838]
related_decisions: [DR-001, DR-008]
---

# Bound each server render's API reads by one request-scoped read deadline

## Context and Problem Statement

DR-001 bounds one failover call (`FAILOVER_BUDGET_MS`, 8 s) but not a page. A render makes
several calls in turn: lite post reads, then the stock reads they fall back to. With every node
stalled, a post page answered 503 only after 24 s, having sent 10 upstream requests. Many renders
waiting that long in an outage pile up, and each keeps asking every node. A page needs one bound for
all its reads, on top of the per-call budget. The bound must also reach reads made through the
shared server caches (feed, profile, community), whose single load serves many requests.

## Considered Options

* One `AbortSignal` per request, scoped by React `cache()` in the blog's server components and
  installed for the transaction layer through a `globalThis` registry. Every failover chain consults
  it at the start of each call, and the read client's requests abort on it.
* A deadline value carried in an `AsyncLocalStorage` that each page enters around its render
* A per-call budget only (status quo, DR-001)

## Decision Outcome

Chosen option: **"One `AbortSignal` per request, scoped by React `cache()`"**. Next's App Router
gives a page no hook around its whole render, `generateMetadata` included. React `cache()` is the
request scope that server components and metadata already share (`getPostCached`). An `AbortSignal`
also aborts the `fetch` of a running attempt directly.

The rules future server-side reads must keep:

* A server failover chain passes `deadline` (`IServerFailoverOptions.deadline`). Past the deadline a
  call starts no attempt, retry or hedge and rejects with `ReadDeadlineError`. `isTransportError`
  counts that error as a transport error, so a page that maps read failures to
  `ServiceUnavailableError` answers 503 with `Retry-After`. An attempt that was cut short is not
  recorded against its node.
* A shared load belongs to no single request. `StaleWhileRevalidateCache` runs `load` outside every
  render's deadline (`runOutside`), so the load keeps only its own load timeout (#1838). Each waiter
  stops waiting at its own deadline, and a render past its deadline starts no foreground load for a
  missing or expired entry. A background reload of a stale entry it is served still starts, outside
  every render's deadline.
* The deadline is `DENSER_RENDER_READ_DEADLINE_S` (default 10 s), counted from the render's first read.

### Consequences

* Good, because a render answers within about the deadline however many reads it makes in turn, and
  no failover call of that render starts after the deadline.
* Good, because the per-call budget, the hedging (DR-008) and the operator-node rule (DR-009) are
  unchanged.
* Bad, because the registry has to be installed by the root layout's server-components module
  (`apps/blog/lib/render-deadline.ts`). A server read outside a render (a route handler or server
  action, where `cache()` keeps nothing) gets a fresh deadline per call, so it is bounded only by its
  own failover budget.
* Bad, because only failover chains consult the deadline. Reads that bypass the failover, such as
  `getNodeReadChain`'s per-node questions (e.g. the `lite.get_info` probe), may still start after
  it. Requests of the wax chain (`getChain()`) are abandoned at the deadline, not aborted: they run
  on until their own request timeout.
* Bad, because a new server cache or read chain must follow these rules itself: it must pass
  `deadline`, run a shared load outside the deadline, and bound its waiters by it. Otherwise it
  reopens the unbounded render.
