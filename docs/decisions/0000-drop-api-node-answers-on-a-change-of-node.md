---
date: 2026-12-08
status: accepted
decision-makers: []
consulted: []
informed: []

id: DR-PENDING
proposed_by: claude
area: transaction/observer
related_issues: [1850]
related_decisions: [DR-007, DR-009]
---

# Drop answers of one API node on a change of node, and verify the own-lists cookie on the server

## Context and Problem Statement

Two kinds of answer outlived the node that gave them. The browser kept its query cache across a
change of API node (only failed queries were retried after an automatic switch, nothing after a
choice on `/healthchecker`), so a query cached for good, like the wallet's authority, was shown,
edited and signed as the old node had answered it. And DR-007 let the server render a signed-in
user's feeds with the default observer whenever the `observer-no-own-lists` cookie named the user:
a cookie written by page script from one browser node's answer, kept for 24 hours, not tied to the
session. A lagging or failing node switched the user's mute filtering off in server renders for a
day, also after the node was changed. DR-009 keeps the server's own calls on the operator's nodes;
this cookie let a browser node's answer decide a server render all the same.

## Considered Options

* Invalidate the whole query cache on a change of node and refetch the active queries; the server
  checks the lists itself when the cookie names the user
* Reload the page on a change of node
* Keep the server trusting the cookie, with a shorter lifetime

## Decision Outcome

Chosen option: **"Invalidate the whole query cache; the server checks the lists itself"**, because a
reload would lose unsent editor state, and a cookie of any lifetime still carries a browser node's
answer into a server decision.

* A change of node is an automatic switch (`onApiNodeSwitch`, once per node switched to) or a
  different per-set choice saved on `/healthchecker` (`onApiNodeChoiceChange`). On either the browser
  invalidates every query (`refreshQueriesOnApiNodeChange`): active ones refetch at once, inactive
  ones when next used, and the stored own-lists answers of every account are dropped.
* A query kept fresh for good (`staleTime: Infinity`) must still refetch on mount once invalidated
  (no `refetchOnMount: false`). The wallet's authority is not editable while an invalidated copy is
  read again.
* The server takes the cookie only as a hint (DR-007's rule otherwise stands): when it names the
  signed-in user, the server reads the user's lists through its own nodes, keeps the answer per
  account in a process cache for `OWN_LISTS_TTL_MS`, and sends the default observer only when its
  own answer says "no lists". Without the cookie, or when its read fails, it sends the username.

### Consequences

* Good, because everything read from a node the browser left is read again (active queries at once, others when next used). Pages keep showing the old copy until their refetch settles, and a refetch that fails leaves the old data in place, so the wallet's authority is then shown and editable again as the old node answered it, and a wrong answer
  from one node no longer turns a user's filtering off in server renders.
* Bad, because every change of node refetches every active query at once, and every query a page
  depends on must tolerate being invalidated at any time (a form seeded from a query is reset).
* Bad, because the first server render with the cookie per account and process waits for three
  list reads, and an account that removed its last list keeps the username in server renders until
  the server's answer expires (up to 24 hours).
