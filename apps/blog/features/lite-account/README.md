# Lite accounts (blog)

Lite accounts post without a Hive account: a gate account broadcasts the comment, the lite
account signs an attestation, and the `lite_posts` app next to hivemind verifies it.

## Turning the feature off

`REACT_APP_LITE_ENABLED` (`isLiteEnabled`, `packages/ui/config/lite.ts`) is on unless it says `no`
(also `false`, `off`, `0`). The server reads its own environment, the browser `/__ENV.js`. Off:

- `lite-api.ts` looks up no lite node: no `lite.get_info`, post reads on `bridge.*` (or hivemind
  REST), `getPostsNamespace()` is `bridge`, and the profile, social and notification reads take
  their stock paths; the browser's `peekLiteApiInfo()` is null, so lite UI keyed on it stays hidden;
- the API sets (`resolveServerApiSetsConfig`) route no `lite` set, so neither engine probes it and
  the node picker lists none (blog and wallet);
- `liteGatewayUrl()` names no gateway, so `/api/lite-gateway/*` and `/api/lite-reply*` answer as
  unconfigured, and the browser's relay info is "no relay" without asking `/api/lite-reply`;
- the header shows no lite identity menu or expiry banner, a stored identity is left in storage
  and not read (`useStoredLiteIdentity`), `/@did:lite:<name>` is the not-found page, the lite
  badges render nothing and the mention pill is dropped by `html[data-lite='off']`, which the root
  layout sets from the server's setting and `ClientEffects` from the browser's.

## Two kinds of API node

- **Stock node** (no `lite` API, or `lite_posts` not installed): `bridge.*` returns lite posts in
  *compat* form — `author` is the gate account, the lite name is in `json_metadata` (see
  `lite-attribution.ts`). `lite.get_info` answers a JSON-RPC error (`-32601 "Api not found lite"`,
  or jussi's "Unable to map request to endpoint.").
- **Lite-aware node**: `lite.get_discussion|get_post|get_ranked_posts|get_account_posts` take the
  same params as their `bridge` twins and return *native* output — `author`, `parent_author`, the
  `get_discussion` keys and `replies` name lite authors as `did:lite:<name>`. A DID `author` /
  `start_author` with its permlink resolves to the post.

## Probe and namespace switch

`packages/transaction/lib/lite-api.ts` asks the current API node `lite.get_info` (on that node
only, never through failover) and caches the answer per endpoint for 10 minutes; an error, a
transport failure or an answer without the `native` mode means "not lite-aware" and is cached too.
`getPost`, `getDiscussion`, `getPostsRanked` and `getAccountPosts` (`bridge-api.ts`) then call
`lite.*` on a lite-aware node and `bridge.*` everywhere else; a `lite.*` call answered "Api not
found" marks the node not lite-aware and is retried on `bridge.*`. The answer is per node, so a node
switch (by the user, or by failover) is probed on its own. A server process can shorten the TTL with
`DENSER_LITE_PROBE_TTL_S` (0 = ask before every read), as the fixture and dev stacks do: their
recordings swap what answers behind one endpoint. In failover, "Api not found" on a
`lite.*` call means the node cannot serve it (the next node is asked; its health is kept as
`<node>/lite`), not a definitive answer.

A `lite.*` post read gets 3 s (`DENSER_LITE_READ_BUDGET_S` on a server), as its request timeout and
in all. One that fails on transport (timeout, network error, 5xx) or runs out of budget is read
again the stock way, and post reads skip `lite.*` on that node for 30 s, the API sets engine's
cooldown of a node it found down; the node stays lite-aware. Failover reports the failed request to
the engine, as it does every call. `lite.*` calls fail over within the lite set's routes only:
the engine's order, then the set's preferred nodes it does not know to lack `lite` (so a node not
probed yet is still asked). The configured nodes, which were picked for core, are used for `lite`
only while no routes are known at all.

React-query keys of these reads end with the namespace (`'lite' | 'bridge'`): `usePostsNamespace()`
(`use-lite-api-info.ts`) in components, `currentPostsNamespace()` for keys built in mutations. Both
are `'bridge'` until the probe has answered. The server's feed and profile caches add it to their
`network` key.

## Rendering DID authors

`lite-did.ts` recognises `did:lite:<name>`. Names follow `isValidLiteName`, whose pattern is copied
there, not imported: the package has one entry point, which would bundle its signing code into every
feed page. A DID author is shown by its bare name with `LiteDidBadge` (`LiteAuthorBadge` stays the
json_metadata badge of compat output), links its lite profile (`AuthorProfileLink`, `/@did:lite:<name>`),
and gets the local placeholder avatar. The author popover shows `LiteAccountCard` (its name links the
profile); a guest acting as a lite account gets Follow / Mute there (see "Lite social" below), a
signed-in Hive user none. Post URLs keep the DID
(`/<category>/@did:lite:<name>/<permlink>`); the post route accepts it and asks the node, which
resolves it. On a stock node such URLs never arise; a pasted one is a normal not-found.

The guest reply box writes its optimistic entry under the DID (key `did:lite:<name>/<permlink>`)
on a lite-aware node and under the gate account on a stock node.

Native output names the gate account only in `url` (`/<category>/@<gate>/<permlink>`, a comment
`…#@<gate>/<permlink>`); `liteL1Author` (`lite-ownership.ts`) reads it from there. A guest reply to a
DID-authored post or comment sends that gate account as the L1 `parent_author` while the cache
keeps the DID. Not covered yet: voting on a DID-authored post or comment.

## Lite profile

`/@did:lite:<name>` is the `[param]` profile route. Its layout (`(user-profile)/layout.tsx`) hands a
DID to `LiteProfileRoute` (`lite-profile-route.tsx`), which reads `lite.get_profile` through
`getProfileLiteAccount` (the server's profile cache, keyed by node and namespace). `getLiteProfile`
(`packages/transaction/lib/lite-api.ts`) asks only a node whose `lite.get_info` lists `get_profile`;
any JSON-RPC error (e.g. "account does not exist") is null, a transport failure is thrown (503). Null
renders the not-found page, so a node without lite support answers 404 for every DID route.

`LiteProfileLayout` shows the card (`lite-profile-card.tsx`: name, badge, "Lite account", joined date,
post count; no wallet) and the Posts / Comments / Replies tabs, which are the L1 tab pages
(`posts`, `comments`, `replies`) reading `getAccountPosts` with the DID through `readPosts`, so server
and browser go to `lite.get_account_posts`. On a node without the social app `/@did:lite:<name>`
redirects to its Posts; the `(posts-tabs)` layout drops the Payouts sub-tabs for a DID. The sub-routes
only Hive accounts have (notifications, communities, payout, settings, the lists but `muted`) use
`HiveAccountLayout` (`lib/hive-account-route.tsx`): not-found for a DID, from the segment's layout so the
404 is a real one (a page under a `loading.tsx` would stream a 200). Followers, followed, `lists/muted`
and feed use `SocialAccountLayout`: a DID passes only where the node serves the social graph.

A Hive account's profile shows "Lite-account gateway" (`LiteGatewayNote`) when its `lite.get_profile`
answer carries `lite.gateway = true`; the browser asks only when the node's known `lite.get_info` lists
the method. `liteProfile.spec.ts` covers both (recorded from steem-16).

## The browser's lite account in the header

For a reader who is not signed in, `LiteIdentityMenu` (in the header's avatar slot) shows the stored
identity: placeholder avatar, name and badge, with View profile, Sign in with a Hive account (the
sign-in dialog) and Forget this lite account. It reads `lite-identity` with `useStorageWithTTL`, not
`useLiteIdentity`, so the header does not bundle the signing package, and the identity written by the
name dialog shows at once (same-tab storage event). Forget (`lite-forget-dialog.tsx`) says the key is
only in this browser and runs `forgetLiteAccount` (`lite-storage.ts`): it removes every `lite-*` key
(identity, reply and root-post drafts, the root queue, the sign-in mark) except the device's
`lite-client-id`; an identity whose keys are in Safe Storage is first taken out of the wallet (see
"Safe Storage" below). Signing in shows the normal user menu; the identity stays stored.
`liteIdentity.spec.ts` covers it.

## Guest posting preflight

The gateway is `DENSER_SERVER_LITE_GATEWAY_URL` (`lib/lite-relay/gateway-url.ts`, `.env.blog.example`).
There is no default: unset or blank, `/api/lite-reply` answers `{"enabled": false}` without asking any
host and the gateway routes answer 503 `relay_unavailable`, so guest features stay hidden.
`/api/lite-reply` relays its `/info` and `/reply`; `/api/lite-reply/health` relays its `/health`
(status, hived lag, per-pool `reply` / `root` readiness), shared by all requests for 5 s and always
answered 200 — a missing or unreachable gateway reads `{"status":"down"}`.

Guest replying is offered only when the relay is enabled, the API node is lite-aware
(`useLiteApiInfo`) and the last health answer (`useLiteGatewayHealth`, fresh for 10 s, re-asked on
window focus) is not `down`; otherwise the Reply button opens the sign-in dialog as for any other
reader. Health is re-asked when the button opens the box and again right before posting.
`readiness(health, kind, pool)` turns an answer into ok / `down` | `degraded` | `busy` | `hived`:
the button toasts the reason instead of opening, and the box keeps the draft and disables Post for
the gateway's `available_in_s` (10 s when it names none), or toasts and keeps the draft when the
gateway is down.

## Picking a lite name

The name dialog (`lite-name-dialog.tsx`, from the guest reply box and the guest post entry) checks
names with the gateway's `GET /names/{name}/availability` through `/api/lite-gateway`
(`checkLiteNameAvailability`, `lite-name-availability.ts`). The grammar is checked first; a
grammatical name is asked 300 ms after typing pauses (`lite-name-checker.ts`), and each new name or
suggestion aborts the request before it, so an answer never lands on a newer name. The dialog says
checking, available, taken by a lite account, taken by a Hive account, not a valid Hive name, or that
the gateway could not be asked; Confirm takes an available name, and also an unchecked one when the
gateway is unreachable (it still refuses a taken name at posting time). The first name offered and
"Suggest another" generate up to 5 names until one is available. When a reply or post is still
refused with `name_taken` (someone took the name meanwhile), the identity is dropped and the dialog
reopens on that name, marked taken; the draft is kept. `playwright/tests/fixture/liteName.spec.ts`
covers it with the gateway answered in the browser.

## Guest root posts

`/api/lite-gateway/<path>` (`app/api/lite-gateway/[...path]/route.ts`) passes an allow-list through
to the gateway (`lib/lite-relay/gateway-paths.ts`): `POST reply`, `POST post`, `POST edit`, `POST
delete`, `GET|DELETE queue/<id>`, `POST queue/<id>/post` and `GET names/<name>/availability` (a name in
the lite grammar only); anything else answers 404 `not_found`. Bodies and statuses
are relayed as the gateway answers them, with the client IP forwarded and a 15 s timeout; a non-JSON
answer becomes 502 `relay_unavailable`. `/api/lite-reply` stays the alias of `/info` (GET) and
`/reply` (POST).

A reader who is not logged in gets the guest editor on `/submit.html` (`lite-post-entry.tsx`) when the
deployment's gateway is enabled; the header's pencil asks `/api/lite-reply` on click and opens the
editor there, the sign-in dialog elsewhere. Without an identity in this browser, the lite name dialog
comes first. The editor (`lite-post-form.tsx`) takes a title, the body, tags and "My blog" (the first
tag is the category) or the community the page was opened for (`?category=hive-…`). Its draft is
`lite-postData-new` (30 days) and survives every failure.

Submitting (`use-lite-root-post-mutation.ts`) re-asks `/health`: `readiness(health, 'root')` refuses a
down gateway or a busy lane that cannot queue (toast, draft kept); a lane that can queue goes ahead
and toasts the estimated wait. The request is `buildLiteReplyRequest` in root form (`parent_author`
'', `parent_permlink` = the category) for `/info.gate_account`, with the gateway's
`max_expiration_minutes`, so the attestation outlives a normal queue wait. A 200 goes to the post:
`/<category>/@did:lite:<name>/<permlink>?pending=1` when the API node is lite-aware, under the
gate account (`l1_author`) otherwise. Gateway errors map to `lite_account.root_post.errors.*`
(`lite-root-post.ts`).

A 202 shows the queue panel (`lite-queue-status.tsx`) instead of the editor: position (asked every
20 s), a countdown to `due_at`, and Cancel (`DELETE queue/<id>`, which refunds the quota). It runs
`waitForLiteQueue`, whose `resign` signs the same content again for the gate the gateway reserved. The
ticket and the exact content are kept as `lite-root-queue` for `max_wait_s` + `sign_window_s`, so a
reload resumes the wait. An expiry (`sign_window_elapsed` | `wait_exceeded`) or another failure is
explained, with Try again and Back to the editor.

`playwright/tests/fixture/liteRootPost.spec.ts` posts as a guest against a real gateway. It runs on a
dev stack started with `DENSER_SERVER_LITE_GATEWAY_URL` (the steem-16 test namespace,
`https://steem-16.syncad.com/lite-gateway-api`) and skips everywhere else, the fixture suite included.

## Editing and deleting own posts

A post or comment is the guest's own (`useIsLiteOwner`, `lite-ownership.ts`) when its author is
`did:lite:<identity name>` (lite-aware node) or, on a compat node, when the json_metadata marker of the
relay's namespace names the identity as attester. The gateway checks the claim: it must have relayed
the post for that lite account, signed by the same device key. For the owner, and only for a reader
who is not logged in, the post page and the comment footer show Edit when `/info.features.edits` and
Delete when `/info.features.deletes` (without `tombstone_deletes`, only where hived would delete: no
replies, no net-positive votes, before payout). Both need the post's L1 location (gate account and
permlink); a guest's optimistic reply has one once the gateway answered its `/reply` (its `url` gets
the `#@<gate>/<permlink>` the node will serve).

Lite accounts are shared by every gateway, but only the gateway holding the L1 author's posting key
can change a post (another answers `wrong_gateway`). When `/info.gate_accounts` is present and does
not list the entry's L1 author, the owner gets neither button but "Posted through another gateway"
(`lite-foreign-gateway-note.tsx`), linked to the `lite.gateway_url` of that gate's `lite.get_profile`
when the node serves the method and the URL is a web address. A gateway without `gate_accounts` (older
than lite_gateway#30) is taken to have posted it, as before.

Edit opens `lite-edit-form.tsx` with the current content: title, body and tags for a root post (its
category stays first; hived does not move a post), the body for a comment (posted without a title,
like every guest reply). Saving (`use-lite-manage-mutations.ts`) signs `buildLiteEditRequest` (same
permlink, same L1 parent) and POSTs `/api/lite-gateway/edit`; the cached discussion and post show the
edit at once and a validated refetch replaces them once the node shows the new body. A failure
restores the cache and toasts `lite_account.manage.errors.*`; the editor keeps the text.

Delete asks first (`lite-delete-dialog.tsx`, which says a post with replies or votes stays as a
tombstone) and POSTs `buildLiteDeleteRequest` (with the tombstone attestation) to `/delete`. By the
answer's `mode`: `l1_delete` takes the entry out of the cached discussion (the open post navigates to
its parent, or to `/created/<category>` for a root post); `tombstone` keeps it with the tombstone
content. A tombstone (`isLiteTombstone`: the marker says `deleted: true`) renders like a deleted post,
"Deleted by the author." in place of the body, without Edit or Delete.

`playwright/tests/fixture/liteManage.spec.ts` runs edit and delete against a mocked gateway in the
fixture suite, and against a real one (LITE-MANAGE-04: reply, edit, delete) on a dev stack started
with `DENSER_SERVER_LITE_GATEWAY_URL`.

## Lite social

The node's `lite.get_info` names the lite social app in `apps.social` (`lite_social`, or
`lite_social_test` in the test namespace). Every social feature is gated on it (`liteSocialApp`,
`packages/transaction/lib/lite-api.ts`): a lite-aware node without it shows none of what follows.

**Reads.** `readLiteSocial` runs a read on the current node only when it advertises the app, else
resolves null and the caller keeps its stock read (`lite-social-api.ts`). On such a node
`getFollowers` / `getFollowing` (`hive-api.ts`) read `lite.get_followers` / `lite.get_following`
(lite followers appear as `did:lite:<name>` rows; `did:hive:<name>` is turned back into the bare
name), and the profile's follow counts come from `lite.get_follow_count`, which counts lite follows
(`lite.get_profile`'s and `bridge.get_profile`'s `stats` do not). The follower / followed lists show
a DID by name with the badge (`AccountNameLink`), with no Hive follow buttons. A lite profile on such a
node opens on its Blog (`sort=blog`: its root posts and reblogs, which carry `reblogged_by: [did]`),
adds Followers / Following / Muted Users (`LiteFollowList`) and, for the browser's own lite account,
Feed (`/@did:lite:<name>/feed`, `sort=feed`, also the header menu's "My feed"); its card shows the
follow counts and the `set_profile` fields (`metadata.profile`).

**Observer.** For a reader who is not signed in and holds a lite identity, on such a node,
`useEffectiveObserver().liteObserver` is the DID; post, discussion, profile-posts and ranked-post reads
(including `tag=my`, which a guest without one does not read at all) send it, so the lite account's
mutes apply. Suggestions, search and community
reads keep the account observer. The server does not know the identity (it is in localStorage): those
pages render as before and the browser reads again with the DID.

**Writes.** A social op is one L2 transaction (`lite-social.ts`): `{ method, args: { actor:
did:lite:<name>, … } }` (`follow|unfollow|mute|unmute { target }` with targets as DIDs,
`did:hive:<name>` for a Hive account; `reblog { author, permlink }` naming an attested post by its
gate, `liteL1Author`; `subscribe { community }`; `set_profile { profile }`, at most 8192 bytes of JCS),
signed with the identity's posting key over `l2Digest(signed fields, /info.chain_id)` with the
package's `signL2Transaction`, `app` = the node's social app, 10 minutes' expiration. It is POSTed as
`{ tx }` to `/api/lite-gateway/l2` (allow-listed), which relays the gateway's `POST /l2`: a 202
`{ trx_id, gate, app }`, or `{ ok: false, code, message }` (`rate_limited` with `retry_after_s`,
`auth_failed`, `wrong_signer`, …). `lite-social.ts` imports the signing package and is loaded on the
first click only; the buttons read the identity from storage (`useStoredLiteIdentity`).

The buttons (Follow / Mute in `ButtonsContainer` for a guest and on `LiteAccountCard` and the lite
profile card, Subscribe in `SubscribeCommunity`, the reblog dialog's OK for root posts, Edit profile for
the owner) are offered when `useLiteSocialAccess(method)` holds: the node advertises the app, the
deployment's gateway lists the method for it in `/info.limits.l2.apps`, and the identity is
`registered`. The gateway refuses ops of a lite account it has no posting authority on record for
(`auth_failed`), and an account is registered only by its first reply or post (there is no L2
registration through `/l2`), so an identity that has not posted yet gets the sign-in buttons as before.
Elsewhere the guest gets the sign-in buttons too, and a signed-in Hive user's buttons are unchanged.

`use-lite-social-mutation.ts` changes the cached relations of the lite account
(`['liteSocialRelations', did]`: follows, mutes, subscriptions) and the follow counts at once, and a
validated refetch (4, 10 and 20 s) replaces them once the node shows the op. A failure restores them and
toasts `lite_account.social.errors.*`; `rate_limited` also disables the button for `retry_after_s`
(`useRetryCountdown`). A reblog has no cached state: it toasts and closes the dialog.

`playwright/tests/fixture/liteSocial.spec.ts` (recorded from steem-16, with `/l2` answered in the
browser) and LITE-SOCIAL-08 in `liteProfile.spec.ts` (a node without the social app) cover it.
LITE-SOCIAL-02, -03 and -04 read the on-chain ops of `lite-smoke-1016` in `lite_social_test`: its mute of
`swarmpost` (a `hive-107705` feed is empty for it, the post is grayed), its reblog of a root post by
`crisp-koala-499` (the Blog tab) and its subscription to `hive-13323` (`/created/my`, Joined). steem-16
times out `lite.get_ranked_posts` with `sort=trending, tag=my`, so the spec reads `/created/my`. The lite
profile has no communities list.

## Passkeys: securing, signing in, devices, signing out

The passkey signer is one way to secure an account; Safe Storage, below, is the other.

Everything here shows only where a passkey signer is configured (below), the deployment pins no lite
chain other than the site's, and the gateway relays `lite_account.update_authority`: its `/info.limits.l2.apps[<apps.account>]` lists it
(`relaysUpdateAuthority`, `lite-authority-state.ts`; `useLitePasskeyAccess`, `use-lite-passkey.ts`). Elsewhere the header menu, the profile and Forget are as
before.

**Pinned chain and app.** The site's chain id (`REACT_APP_CHAIN_ID`, `siteConfig.chainId`) and
`REACT_APP_LITE_ACCOUNT_APP` (`configuredLiteAccountApp`, default `lite_account`, `packages/ui/config/public-vars.ts`)
fix what the owner key and the passkey root sign for (the L2 digest's chain id, the transaction's `app`) and the
custom_json id the L1 check accepts; the gateway's `/info` `chain_id` and `apps.account` never do. The lite chain is
the L1 chain: lite_account verifies L2 signatures with its HAF build's `HIVE_CHAIN_ID`. `REACT_APP_LITE_CHAIN_ID`
(`configuredLiteChainId`) is an optional check of that: naming another chain than the site's, there is no passkey UI
and no graduation. `pinnedLiteRelay` (`lite-relay-pins.ts`) gives the flows the pins together with what
`/info` names, and every flow (secure, sign in, renew, remove, sign out, graduate, retry link) starts with
`refuseForeignGateway`: a gateway naming another chain or app is refused with `gateway_mismatch` before anything
is read, signed or relayed, since it could take an edit signed for its own values and broadcast it where
lite_account never applies it.

**Signers.** `REACT_APP_PASSKEY_SIGNERS` (`configuredPasskeySigners`, `packages/ui/config/public-vars.ts`,
parsed by `packages/ui/lib/passkey-signers.ts`) lists the passkey signer sites (hive-passkey-signer): a JSON
array or comma-separated origins, https only (http on a loopback host). There is no default: unset,
empty or with no valid origin the list is empty, and no passkey is offered anywhere — no Secure dialog,
signer picker, device-expiry banner, lite passkey sign-in or identity-menu passkey items, no "Passkey
signer" login type, and `SignInForm`'s `passkey` opens on safe storage instead. With one, nobody is asked; with several, the Secure dialog offers them by
host (`lite-signer-picker.tsx`). The signer opens as a popup at `<origin>/sign/` from the click
(`signer-client.ts`: the page posts `{ hiveSignerReady, hiveSigner: "1" }`, takes one
`{ hiveSigner, id, method, params }` and answers `result` or `error.code`), so the CSP needs no entry.
A closed popup is `cancelled` and says nothing; every other code has a `lite_account.signer_errors.*`
message. Every result may carry the signer's report of what answered the ceremony,
`authenticator { attachment, transports, aaguid, name, description }` (hive-passkey-signer SPEC §5.2;
`description` always present, `name` the AAGUID's known model); an older signer omits it, and a report
of another shape fails the call as `internal`. `signer-client.ts` (in `packages/smart-signer/lib/passkey`, shared with the
"Passkey signer" login type below) stands in for `@hiveio/passkey-signer-client` until that is published.

The browser opens a signer only from that list. The signer origin recorded for an account — the root
member's `meta.signer`, which the gateway returns as the account's owner wrote it (or as anything on the
way rewrote it), and the stored identity's `signer` — is untrusted text: a hint that is used only when
`trustedSignerOrigin` (`passkey-signers.ts`: the same origin, scheme, host and port, as a configured
entry; no hostname or suffix match) finds it in the list (`chooseSigner`, `lite-signer-choice.ts`). The
Devices tab's remove and renew, the sign-in dialog and graduation choose through it: an untrusted
origin is never opened, and the flow says so (`lite_account.passkey.signer_not_configured`, naming the
recorded host) and opens the only configured signer, or, with several, shows the picker with none
selected (`lite-signer-fallback.tsx`). The sign-in dialog's "Your passkey is kept by" line names only a
trusted origin. Once the user signs with the configured signer, the stored identity records it in
place of the untrusted one (`withPasskeySigner`). The recorded `meta.signer` itself is left as it is.
A device signed in on another browser records in its own `meta.signer` the origin it signed with, never
the root's recorded one.

**Authority.** `GET /api/lite-gateway/names/<name>/authority` (allow-listed) relays the gateway's read of
the account's roles and members (`expires`, `meta { kind, signer, label, authenticator }`,
`effective_until`, `active`);
`lite-authority-query.ts` reads it without the signing package. The edits use the package's builders
(`enrollRoot`, `addDevice`, `renewDevice`, `removeDevice`) in `lite-authority-flows.ts`, loaded on the
click, are relayed to `/l2` with `relayL2` and count as applied once the authority read shows them (polled
for about 50 s; otherwise `not_applied`).

The read is untrusted input to the builders: each restates every member and the threshold of the role
it edits from it, so a gateway (or anything on the way) that added a member would have the owner key or
the root sign it in. Before every edit signed by the owner key or the root (secure, sign in, remove and
renew a device) `vouchedView` (`lite-authority-flows.ts`, classifying with `vouchAuthority` in
`lite-authority-state.ts`) checks the read against what the browser vouches for. Owner members may be
only the browser's own owner key, the stored passkey root, and while securing both; signing in, the
root the read names, which the signer proves by signing. Posting members may be only key members: this
browser's posting key, or `kind: "device"` keys. Every weight and both thresholds must be 1. Anything
else (an account member, another owner key, a backup included, a posting key of another kind) refuses
the edit with `unexpected_member`, naming it, before anything is signed. The other devices' keys exist
legitimately but only their holder knows them: the user sees them by label, key and validity
(`lite-device-confirm-list.tsx`) and continues, which approves exactly those keys; a device the read
lists beyond them refuses too. The Devices tab asks in a dialog before Remove (the removed device is not
listed) or Renew opens the signer; Secure and Sign in list them above their button. Sign out is posting
signed: lite_account applies a self-removal only signed so, and it is not checked.

The header carries only the gate, the warning, the first-post card and the expiry banner
(`use-lite-passkey.ts`, no signing package); the dialogs are `next/dynamic` imports mounted when opened,
with their flow runner (`use-passkey-flow.ts`) and the signer client.

- **Secure this account** (menu item and profile notice for a registered, unsecured identity, and a
  dismissible card after its first post, `lite-secure-prompt.tsx`): pick the signer, then
  `getPublicKeys({ roles: [owner], account: 0 })` (`readPasskeyRootKey`, the only popup). Its answer
  adds the "Passkey" field, pre-filled from the report (`authenticatorLabel`: `name`, else
  `description`, else "Passkey" for an older signer) and editable; then two edits signed by the
  browser's owner key: this device's posting key restated with `expires` 90 days and
  `meta { kind: "device", label, signer }` (the "This browser's key" field, guessed from the user
  agent), then the owner as the root, `meta { kind: "passkey", signer, label, authenticator }`, where
  `authenticator` is the report's public part, `{ attachment, aaguid, name }` as far as known
  (`authenticatorMeta`, `lite-passkey-label.ts`; never the transports). The guest may keep the signer origin off chain (the
  dialog's checkbox), which leaves out `authenticator` too, not the label; the origin is remembered
  locally either way. The enrolment is relayed even when the read already shows the root, and the
  owner key is given up only once the app's server, which reads only the operator's API nodes
  (DR-009), shows it on L1 (`confirmIncludedOnL1`, `lite-l1-inclusion.ts`), never the gateway nor
  the node the visitor picked: the transaction the gateway named, in an irreversible block
  (`GET /api/irreversible-transaction`: `transaction_status_api.find_transaction`, then
  `block_api.get_block`, on the server), is the
  custom_json of the pinned account app carrying exactly the signed edit, before its expiration and
  at most an hour before it (l2_framework's `check_expiration` records a later expiration `expired`).
  Both edits expire 10 minutes after the head block time the browser's API nodes give
  (`database_api.get_dynamic_global_properties`, `chainHeadTime`), not the local clock's, so a clock
  that is off does not get the enrolment recorded `expired`. Whoever broadcast it and in which auth form does not matter: lite_account (through l2_framework's
  `process_block_range`) applies every custom_json under its id. Otherwise the flow fails with
  `not_applied` and keeps the owner key; a forged "applied" read alone changes nothing. Once L1
  carries it, the gateway's read is waited for (about 50 s) but no longer required: a read that never
  shows the root does not keep an owner key that no longer signs. Afterwards the stored identity
  drops `ownerWif` (and Safe Storage its owner key).
- **Sign in on this device** (`lite-sign-in-dialog.tsx`, name field focused): the name, the authority
  read, the signer the root names (else the only one configured, else the guest picks), a fresh posting
  key added by the root (`signL2Transaction` in the signer) with `expires` 90 days and the "This
  browser's key" label (guessed from the user agent). The passkey's own member is not touched; the
  result toast names what signed ("Signed with YubiKey 5 Series") from the report. A browser holding
  another lite identity forgets it first. Three entry points:
  - the Login dialog (`components/dialog-login.tsx`, `lite-login-entry.tsx`): a link under the Hive
    sign-in form, shown where the API node's `lite.get_info` is known to be lite-aware and the gateway
    relays `update_authority`; it closes the Login dialog and opens this one. A fresh browser starts
    here. The gateway is asked only on a lite-aware node;
  - the name dialog's link, for a guest who started a reply or post;
  - the identity menu, to switch accounts: its "Sign in" opens the Login dialog, and so its link.
- **Sign out** (menu, secured identity): `removeDevice` signed by this device's key, then
  `forgetLiteAccount`. Forget stays, and says what it costs: for an unsecured identity that the account
  is lost, for a secured one that the device key stays until it expires.
- **Devices** (`/@did:lite:<name>/devices`, the owner's tab): first, read-only, the passkey owner
  members (`kind: "passkey"`, and `kind: "backup"`) by their labels (`passkeyMembers`,
  `lite-passkey-members.tsx`); then every posting member with its label and validity; Remove
  another device and Renew this one within 7 days of its expiry, both signed by the root in the signer.
  `LiteDeviceExpiryBanner` (header, every page) announces that window from the stored
  `deviceExpires`.
- **Warnings** (`securityWarning`): no `kind: "passkey"` owner member → "This account lives only in
  this browser"; one passkey and no `kind: "backup"` member → the backup note, naming the passkey by
  its label when it has one (`useLiteSecurityWarning` returns the warning and the root's label).

**Stored identity** (`lite-identity-record.ts`): `secured`, `signer`, `deviceExpires`, and `ownerWif`
only while unsecured; `ownerPublicKey` is the root's once secured. A record stored before this reads as
unsecured with its owner key (`readStoredLiteIdentity`); nothing is rewritten until the identity changes.
`keyStore` says where the private keys are (Safe Storage below); absent reads as `local`.

`liteIdentityPasskey.spec.ts` (LITE-ID-01, 02, 04–08, 11, 21 for a forged read, on the `liteSocial` recording) and
`liteIdentityPasskeySignIn.spec.ts` (LITE-ID-03, LITE-ID-09 for the first-post card and LITE-ID-10, 13, 15 for
the Login dialog's link, on `litePost`; its node-without-lite case in `liteLoginEntry.spec.ts`) cover it, with the gateway's authority and `/l2` answered in the browser from one authority the relayed edits change, and the popup served by a stub
speaking the signer protocol (`support/litePasskeyContext.ts`, reporting a YubiKey unless a spec
says otherwise): fixture runs have no network, so the real
signer and its passkey (PRF) are its own e2e's business.

## Safe Storage: the keys behind a password

A new identity keeps its WIFs in `lite-identity`, in the clear: no password, nothing to lose yet. The
guest can move them into Safe Storage, hb-auth's Beekeeper wallet in IndexedDB, encrypted with a
password; nothing else about the lite flows changes.

**The key store.** Every lite signature goes through one seam (`lite-key-store.ts`): per identity, the
public keys this browser holds and `sign(role, fields)`, one signature per key over
`l2Digest(fields, chainId)`. `local` signs with the record's WIFs (`signDigest`); `safe-storage` asks
hb-auth (`client.sign(username, digest, keyType)`, key type `owner` or `posting`). `openLiteKeyStore`
(`open-lite-key-store.ts`) loads the signing package on the first signature, and hb-auth's worker only
for a Safe Storage identity. Social ops, mark-read, the passkey flows' `enrollRoot` / `addDevice`
(owner) and `signOutDevice` (posting) and the graduation's `link` sign through it; reply, root post,
edit and delete build their requests with the package's builders and sign each transaction again
through it (`lite-signed-requests.ts`). The passkey signer still signs its root edits in its popup.

**The entry.** hb-auth's username for the identity is its DID tagged with the posting key,
`did:lite:<name>:<8 characters of the posting key>` (`liteWalletUsername`, `lite-wallet.ts`). No Hive
account name contains `:`, so it never shares a wallet with a Hive account of the same name, and
smart-signer's Hive Safe Storage sign-in leaves `did:lite:` entries out of its list
(`hiveSafeStorageUsers`, `@hive/common-hiveio-packages/lite-wallet-users`). Beekeeper takes such a
wallet name, but hb-auth's `register` and `authenticate` build a Hive transaction for the username,
which wax refuses for a DID; the offline client never checks that transaction against the chain, so
`LiteWalletClient` (`packages/common-hiveio-packages/src/hb-auth/lite-wallet-client.ts`, through
`hbauthService.getLiteWalletClient()`) is hb-auth's `OfflineClient` registering and authenticating
through its worker without it. The tag: Beekeeper deletes no single wallet (hb-auth's worker
`unregister` deletes them all), so a forgotten entry's wallet stays under its old password, and the
same account signed in again here has a new posting key and a wallet of its own.

**Securing.** Where a registered identity's keys are still in the record (both keys, or a passkey-
secured identity's posting key), the identity menu offers "Secure in Safe Storage", and so do the
profile notice and the first-post card where no passkey signer can secure it. Where one can, "Secure
this account" opens the passkey dialog with "Or keep the keys in this browser's Safe Storage" under it
(`lite-secure-dialog.tsx`). The form (`lite-safe-storage-form.tsx`) takes a password twice (smart-
signer's `passwordSchema`), registers the owner key and then the posting key under the entry
(`moveKeysToSafeStorage`; a key left by an unfinished attempt is replaced), and stores the record
without WIFs, `keyStore: "safe-storage"`. Then, where `shouldOfferPasskey` holds (the browser supports
it, no passkey yet, not dismissed), it shows smart-signer's `PasskeyPrompt`, the same offer as after a
Hive Safe Storage sign-in, with its "Not now" and "Never ask again". A Safe Storage identity can still
be secured with a passkey: the owner edits are signed with the owner key in the wallet, which is then
taken out of it (`dropWalletKey`).

**Locked.** hb-auth locks the entry after the idle time, or on the menu's Lock (`logout` of the entry
only; hb-auth's `lock` would lock every account of the worker). A signature asked of a locked entry
first runs the unlock step (`lite-wallet-browser.ts`): `biometricUnlock` where a passkey is registered,
else (or when it fails) smart-signer's password dialog and `authenticate`; the action then continues.
A cancelled step sends nothing and says nothing; a refused one sends nothing and toasts hb-auth's
message through `auth-error.ts` (`LiteWalletUnlockError`, `useLiteWalletFailureToast`). The menu shows
whether the entry is locked (`lite-wallet-menu-items.tsx`, mounted with the open menu).

**Forget** (and Sign out, which forgets) takes the entry out of the wallet first: its session, each
key (`invalidateExistingKey`) and its passkey (`removeWalletEntry`); a failure there is logged and the
account forgotten all the same. Its dialog says the account is lost, as for an unsecured one: a Safe
Storage identity has no passkey root.

`liteIdentitySafeStorage.spec.ts` (LITE-ID-16–20, on the `liteSocial` recording) runs hb-auth's
Beekeeper in the browser: securing from the menu and the profile notice, signing a follow (its
signature recovered to the posting key), Lock and the unlock step with a wrong and a right password,
Forget, both options under a passkey signer and the passkey flow's owner edits signed from the wallet,
and the biometric offer (not the ceremony: no PRF in fixture runs).

## Notifications and mentions

Gated on `lite.get_info.methods` listing `account_notifications` (`servesLiteNotifications` in
`@transaction/lib/lite-api`; the probe is the cached one above): on any other node nothing below
changes and nothing is asked. `@transaction/lib/lite-notifications-api` reads
`lite.account_notifications`, `lite.unread_notifications` and `lite.lookup_accounts` on such a node and
falls back to `bridge.account_notifications` / `bridge.unread_notifications` (and no lookup) elsewhere.

- **Lite identity**: a registered identity (`useLiteNotificationsAccount`) gets its unread count on the
  header's identity button and a Notifications item in its menu; `/@did:lite:<name>/notifications` (the
  profile's Notifications tab, shown on such a node; `NotificationsAccountLayout` lets the DID through)
  renders the same notification list as a Hive account's. "Mark all as read" signs `set_last_read
  { actor, date }` with the identity's posting key under the node's social app and relays it to `/l2`
  (`use-lite-mark-read-mutation.ts`, with `useLiteSocialAccess('set_last_read')`: shown only where the
  gateway relays that method). `date` is the newest listed row's date, which the chain has passed
  (lite_social refuses a date after the op's block time); the count drops to 0 at once and a validated
  refetch takes the node's answer once its `lastread` reaches the date.
- **Hive user**: the bell, the page and the mark-read refetch read `lite.*` for the Hive name, so lite
  follows and reblogs show among hivemind's rows (the node merges them by id). Marking read stays
  hivemind's custom_json: the merged `unread` is computed from hivemind's `lastread`.
- **Rows**: a source named by DID (`@did:lite:<name> followed you`) renders by its name with the lite
  badge, its avatar linking the lite profile (`notificationSource` in `activity-log/lib`).
- **Mention autocomplete**: the markdown editor (posts, replies, the lite reply box) completes `@` plus
  two characters with up to 10 lite names from `lite.lookup_accounts`, asked after a 250 ms pause
  (`post-editor/lib/mention-completion.ts`); choosing one inserts `@did:lite:<name>`, the canonical
  mention form. No completion at all is configured on another node. Hive names are not completed, and a
  plain `@name` is never resolved to a lite account here (only the node does, for its notifications).
- **Rendering**: the renderer links `@did:lite:<name>` to `/@did:lite:<name>` showing `@<name>`, titled
  with the DID (not a Hive usertag); the stylesheet badges `a[title^='did:lite:']` with
  `--lite-mention-label`, which `RendererContainer` sets to the translated "lite account". A DID with an
  invalid lite name stays text; plain `@name` renders as before.

`liteNotifications.spec.ts` (LITE-NOTIF-01–05, recorded from steem-16) covers it, with the lite
identity's notification reads and the gateway answered in the browser (steem-16 had no lite
notification when recorded); LITE-NOTIF-06 (a node without the methods) is in `liteSocial.spec.ts`
and `liteIdentity.spec.ts`, and LITE-PROFILE-04 has the page's 404 there.

## Graduating to a Hive account

Shown only where the deployment pins the lite chain (the link is signed for the pins, and a gateway naming
others is refused with `gateway_mismatch`, as above) and the gateway graduates: its `/info.limits.l2.apps[<apps.account>]` lists `link`
(`relaysLink`, `lite-authority-state.ts`), and only for a registered identity whose owner can sign the
link: secured with a passkey (the root signs), or holding its owner key here (locally or in Safe Storage)
(`useLiteGraduationAccess`, `use-lite-graduation.ts`). Either way a passkey signer gives the new account its
keys. Elsewhere nothing below appears. A gateway that relays `link` but does not advertise
`/info.features.graduate_v2` (the owner-signed `/graduate`, below) still shows the offer, but Upgrade and
Retry link say `graduation_disabled` without opening the signer or asking the gateway.

**Eligibility.** `GET /api/lite-gateway/names/<name>/graduation` (allow-listed; `lite-graduation-query.ts`,
no signing package) relays the gateway's `{ eligible, reason, policy, rewards_hbd, threshold_hbd,
linked_account }`. `graduationOffer` turns it into what the identity menu (`lite-graduation-menu-items.tsx`,
read when the menu opens) and the owner's profile card (`lite-graduation-notice.tsx`) show: "Upgrade to a
Hive account" with the ledger amount (and the threshold, under the `rewards` policy); below the threshold
the item is disabled and says how far along the account is (`1.250 of 3.000 HBD earned (41%)`); an
account not eligible with no threshold to progress to (an allow-list) gets nothing.

**The flow** (`lite-graduation-dialog.tsx`, `next/dynamic` when opened; `lite-graduation.ts` with the
signing package): the Hive account's name, starting on the lite name and checked as typed through the
availability read (`graduationNameState`: hived's grammar and the Hive registry; the lite registry only for
another lite account's name, which the gateway keeps for that account's own graduation). Upgrade opens
the configured signer (`signerChoice`) for one `getPublicKeys({ roles: [owner, active, posting, memo],
account: 0 })` and builds the lite account's `link { name, account, keys: { owner, active, posting, memo }
}` under the gateway's account app. Its **owner** signs it (`graduationOwnerSigner`): for a secured identity
the passkey root, with one more `signL2Transaction` in the same popup (`signWithRoot`); for an unsecured one
the owner key this browser holds (`keys.sign('owner', …)`, after Safe Storage's unlock step). The posting key
never signs a link. The body POSTed to `/api/lite-gateway/graduate` (allow-listed) is `{ tx }` alone: the
signature covers the keys, and the gateway creates the account with exactly those
(`lite-graduation-gateway.ts` posts it itself, as `@hiveio/lite-account`'s `graduate` drops a refusal's
`account`; the `link` is built as the package's `linkOp(name, account, keys)` does). The checklist shows the
keys, the creation, the RC delegation (the gateway does both in that request) and the link. Errors by name
(`lite_account.graduation.errors.*`): `not_eligible`, `name_taken`, `name_invalid`, `daily_cap`,
`graduation_disabled`, `creator_balance`, `rate_limited` (one attempt per hour), `auth_failed`,
`broadcast_failed`; the signer's as everywhere (a closed popup says nothing). Before the account exists
nothing is stored.

**Read-back.** A 202 is not success: the 202's account must be the one signed for and its `keys` (when it
repeats them) the signed ones, and then the account is read through the configured API set
(`database_api.find_accounts`, `getFindAccounts`) until it shows, a few times over about 20 s. Its owner,
active and posting authorities must each be the signed key alone (no account member, weight meeting the
threshold) and its memo key the signed one (`accountHasKeys`). Any difference, or an account that never
shows, ends in `verify_failed` with `lite_account.graduation.keys_mismatch`: nothing is stored, no binding
is remembered, no sign-in is offered.

Once the account shows with the signed keys the stored identity gains `graduated: <account>`
(`lite-identity-record.ts`) and the signer is remembered as the account's (`rememberPasskeyBinding`); the
link counts once the graduation read names the account (polled for about 50 s). A 202 with `link_trx_id:
null`, or a link that does not show up, leaves "Retry link": from the click it opens the signer again for
the keys and the owner's signature, reads the account back as above, and relays the fresh link through
`/l2`. A `not_eligible` naming an `account` (the gateway already created one for this lite account; one
creation per DID) leads to the same retry for that account. The menu offers "Finish the upgrade" (the same
retry) while the gateway's read does not name the account. The lite identity stays valid: the guest can
still post as it, but the menu shows "Now @<account>" and suggests "Sign in as @<account>", and the
profile card says "Upgraded to the Hive account @<account>".

## The "Passkey signer" login type (Hive accounts)

`LoginType.passkey` (`packages/smart-signer`) signs in to any Hive account whose posting key a passkey
signer derives (at account index 0), graduated or not. The Login dialog's other sign-in options list
"Passkey signer" where the dialog asks for the posting key and the deployment configures a signer
(`REACT_APP_PASSKEY_SIGNERS`); the wallet asks for the active key, so it does not show it and needs no
change. Its step (`components/auth/methods/passkey.tsx`) takes two clicks, as the signer's popup takes one
request: "Find my key" asks the signer for `getPublicKeys({ roles: [posting], account: 0 })` and reads the
account's posting authority (`findPasskeyPostingKey`): a derived key that meets the threshold alone is
remembered with the signer (`passkey-binding.ts`, localStorage, until sign-out), any other answer is a
readable message (`key_not_on_account`, `account_not_found`); then "Sign in as @<account>" signs the login
challenge. An account whose key is remembered (as a graduation leaves it) starts at the second click;
the identity menu's "Sign in as @<account>" opens the Login dialog there, and the graduation dialog's
signs in directly (`usePasskeySignIn`).

Every transaction Denser signs for such a session goes through `SignerPasskey` (`signer-passkey.ts`):
the signer's popup gets `signTransaction({ transaction: <L1 transaction, API JSON>, chainId, publicKey:
<the posting key> })` and answers `{ signatures }`. The popup is opened before anything is awaited, so the
click that asked for the signature allows it. A closed popup is a cancellation (no toast); other codes are
named. Posting authority only: `getLoginAuthority` reports the session as holding the posting key, so an
operation needing the active key asks to sign in with it instead, and the signer refuses one anyway. Keys
never enter Denser.

`liteGraduation.spec.ts` covers it on the `liteSocial` recording, with the gateway answered in the browser
and the stub signer of the passkey specs: LITE-GRAD-01 (eligibility, and the disabled progress below the
threshold), -02 (a full graduation, the stored record and the profile), -03 (the gateway's refusals,
nothing stored; a failed link and its retry through `/l2`), -04 (the Passkey signer sign-in refusing an
account whose posting authority lacks the derived key, then, with a matching key, the signer signing the
login challenge and the session becoming the account) and -05 (a gateway that does not graduate: no UI).
A vote of a passkey session is not covered: the recording has no post that account can vote on.
