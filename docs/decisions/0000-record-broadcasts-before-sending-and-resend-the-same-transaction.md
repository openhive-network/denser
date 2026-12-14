---
date: 2026-12-14
status: accepted
decision-makers: []
consulted: []
informed: []

id: DR-PENDING
proposed_by: claude
area: transaction/broadcast
related_issues: [1948]
related_decisions: [DR-009]
---

# Record a broadcast before it is sent, resend the same signed transaction, and settle it through the app's server

## Context and Problem Statement

A node can take a transaction and still answer its broadcast with an error, and so can a gateway in
front of it (an HTTP 502). The apps took such an answer as "nothing was sent". A retry signed a new
transaction with the same operations (new reference block, new expiration, new id), which the chain
applies a second time if the node had taken the first. Three more paths had the same flaw: the WIF,
Keychain, Peak Vault, MetaMask and Google Drive signers sent the signed transaction to
`database_api.verify_authority` before the broadcast; the record of a sent transaction lived only in
the page's memory; and whether it applied was asked of the browser's node, the one that had just
answered with an error. The user keeps a free choice of API node in the browser.

## Considered Options

* Trust the error answer of the node the broadcast went to (before this change)
* Limit the browser to the operator's nodes, so their answers can be trusted
* Record every broadcast before its request goes out, resend the same signed transaction on a retry,
  and ask the app's server, which reads only the operator's nodes (DR-009), how it settled

## Decision Outcome

Chosen option: **"record before sending, resend the same transaction, settle through the app's
server"**, because the chain refuses a transaction id it has applied until that transaction's
expiration: sending the same signed transaction again applies it at most once, whatever any node
answered, and keeps the user's free choice of node in the browser.

* `TransactionService` records a transaction (its HF26 and legacy ids, operations and expiration, per
  signed-in account) in the browser's local storage before `broadcast_transaction` or WorkerBee's
  `broadcast` goes out; the signed transaction is held in the page's memory only. The write is best-effort: `setStorageItem` does nothing when local storage is unavailable and only logs a write that fails (storage full). The broadcast then goes out unrecorded, and a retry signs a new transaction, because the page finds a held transaction only through the stored record. A success drops the
  record (for an observed or background-confirmed broadcast, once the session's block scanner sees a block include it; a background-confirmed one whose scanner cannot be set up is dropped once the node accepts it; a transaction whose expiration cannot be read is not recorded at all). Every other
  failure keeps it, unless it is shown to have come before the request (a failed pre-broadcast
  verification read of wax, wax's private-key-leak refusal).
* Submitting the same operations while a record exists asks `GET /api/transaction-status` of the app
  (blog and wallet), which calls `transaction_status_api.find_transaction` with the ids and the
  expiration on the server, never cached. Applied: the user is told. Expired in an irreversible block,
  or too old to tell: a new transaction is signed. Anything else, or a failure of the route: the page
  that holds the signed transaction sends it again and signs nothing while its expiration has not passed (after it, that page holds the operations back as well); any other page holds the
  operations back.
* The settle loop reports "did not apply" only on the chain's `expired_irreversible`. When the route
  cannot answer, or answers only that it may still apply, until five minutes past the expiration, it reports the outcome unknown and keeps the
  record, so the operations stay held back until the server answers. A record is dropped unread a day
  past its expiration.
* The signers' key check compares the public keys of the signatures (`signatureKeys`, or
  `legacy_signatureKeys` for a legacy-signed transaction) with the keys and weights of the accounts'
  roles and of the accounts those roles list, read through the browser's node. No node gets the signed
  transaction before its broadcast. A role the account's own keys cannot meet alone, or a grant deeper
  than one account, is left to the broadcast.
* The UI keeps an attempt's request id, order id and expiration, or permlink for the next attempt
  after a failure (`useRetryValue`), so a retry is the same operations.

### Consequences

* Good, because a signed transaction applies at most once however a node or gateway answered, and while its record is stored a retry resends it instead of signing new operations (not when local storage could not be written, after the chain answers too_old, or a day past the expiration), and a retry
  after an honest rejection (comment interval, RC, balance) goes out at once as the same transaction.
* Good, because a retry's decision whether an earlier transaction applied, and the settle loop's outcome, come from the app's server rather than a node the visitor picked. A success the session's block scanner (WorkerBee on the browser's node) sees still drops the record, and the lite-account relay's L1 check is outside this.
* Bad, because every new broadcast path must record before sending and classify its failures the same
  way, every new signer must check keys without sending the signed transaction to a node, and every
  new form whose operation draws an id must keep it across a failed attempt.
* Bad, because while the app's server cannot answer, the same operations are held back in a page that
  does not hold the signed transaction (a reload, another tab), at most until a day past the
  expiration; and a node's wrong account answer to the key check can refuse a good key or let a bad
  one through to the broadcast.
* HiveAuth, whose wallet signs and broadcasts itself, is outside this: nothing is recorded for it.
