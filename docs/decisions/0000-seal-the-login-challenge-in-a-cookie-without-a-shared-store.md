---
date: 2026-12-22
status: accepted
decision-makers: []
consulted: []
informed: []

id: DR-PENDING
proposed_by: claude
area: smart-signer/server-sign-in
related_issues: [2064]
related_decisions: []
---

# Seal the login challenge in a cookie, without a shared challenge store

## Context and Problem Statement

`POST /api/auth/login` opened a server session for a login transaction whose challenge equalled the
`<prefix>login_challenge_server` cookie the request sent, and the challenge route handed back any
UUID-shaped value that cookie already held. The request therefore named its own challenge: a proof
made for another deployment, copied from a log or read from a block opened a session here. The
server has to know which challenges it issued, while the apps run as several replicas (blog and
wallet, possibly on one origin) with no store they share.

## Considered Options

* Seal `{challenge, issuedAt}` into the HttpOnly challenge cookie with
  `DENSER_SERVER_SECRET_COOKIE_PASSWORD`, the challenge being `<site origin>#<random UUID>`, and
  accept it only within a lifetime (`DENSER_SERVER_LOGIN_CHALLENGE_TTL_S`, default 600 s)
* Record issued challenges in a store every replica reads, and strike each one off when it signs in
  (strictly one-time)

## Decision Outcome

Chosen option: **"Seal the challenge in the cookie"**, because the deployments have no store their
replicas share, and the seal ties a challenge to this deployment (its password and origin) and to a
time window without one. The login route reads the challenge only by opening the seal, and accepts
only the exact login transaction denser's sign-in builds for it, or, only while HiveAuth is on and `DENSER_SERVER_LOGIN_MESSAGE_PROOF=yes`, HiveAuth's signature of the challenge message without a transaction, checked against the account's keys.

### Consequences

* Good, because any replica, and an app sharing the session password and cookie prefix on the same
  origin, can issue a challenge and check a proof of it; a challenge another tab fetched within half
  its lifetime is handed back, so concurrent sign-ins keep working.
* Good, because the origin in the challenge lets an external signer show which site asks.
* Bad, because a challenge is not one-time: whoever holds both a proof and the user's sealed
  HttpOnly cookie can replay it within the lifetime. A strict one-time check needs a shared store and
  a decision record that supersedes this one.
* Bad, because a look-alike site can still relay a fresh challenge of the real site for the user to
  sign at once; the seal does not stop a live relay.
* Bad, because the challenge seal and the server session share `DENSER_SERVER_SECRET_COOKIE_PASSWORD`:
  rotating it ends both, and every app that is to accept another's challenge must use the same
  password and site origin.
