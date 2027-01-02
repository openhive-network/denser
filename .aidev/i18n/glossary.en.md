# Glossary: English (en)

English is the reference locale: `apps/blog/locales/en/common_blog.json`,
`apps/wallet/locales/en/common_wallet.json` and
`packages/smart-signer/locales/en/smart-signer.json`. The other glossaries
translate the terms below. Status values and how to use this file:
`.aidev/i18n/README.md`.

## Terms

| Term | Status | Notes |
|---|---|---|
| Safe Storage | unreviewed | The browser's password-protected key store. Capitalised as a name in labels ("Safe Storage"), lower case in running text ("in safe storage"). |
| Hive Keychain / Keychain | unreviewed | Product name. |
| witness / witnesses | unreviewed | Never "delegate", which is a delegation. |
| voters | unreviewed | People who voted for a witness or proposal ("Voters" link, voters dialog). |
| votes remaining | unreviewed | "You have 1 vote remaining" style, plural keys with `{{count}}`; zero has its own key. |
| remove a witness vote | unreviewed | "Remove your vote for witness @X" (#1673), "Remove your vote for @X?" (#1662). |
| proposal / proposals | unreviewed | DHF funding proposals. |
| Unfunded | unreviewed | A proposal the DHF does not pay at the current ranking. "(never funded)", phone "(never)". |
| Up to … left | unreviewed | "Up to <amount/> left": the most a proposal can still be paid. |
| refund | unreviewed | The DHF's return proposal. |
| delegation / delegate | unreviewed | Lending HIVE POWER or RC to another account. Revoking one: "Revoke". |
| power up / power down | unreviewed | Verb form "power up" in text, button "Power Up" / "Power Down". |
| HIVE, HBD, HIVE POWER, HP | unreviewed | Token symbols. An amount already ending in "HIVE POWER" takes no extra "HIVE" (#1188). |
| VESTS | unreviewed | Token symbol of vesting shares, which power down and delegation sign: "Amount in VESTS" (#1947). |
| this site's server | unreviewed | The app's own server, which reads only the operator's API nodes, as against the API node the user picked: "this site's server could not load your current profile" (#1944, #1947, #1975). |
| payout / after payout | unreviewed | The post's reward payment, seven days after posting. "+1 vote after payout (not counted)". |
| rewards / claim rewards | unreviewed | "Claim rewards", button "Redeem". |
| curation rewards / author rewards | unreviewed | |
| beneficiary | unreviewed | An account receiving a share of a post's author rewards. |
| post draft / post template | unreviewed | A post saved in this browser before publishing / a stored set of post options the advanced settings load (#1847). |
| posting / active / owner / memo key | unreviewed | Lower case in sentences ("your active key"); title case in key-page headings ("Owner Key"). Other locales keep the key names Posting, Active, Owner, Memo recognisable (#1603). |
| Keys & Permissions / Authorities | unreviewed | Two separate wallet tabs; translations must keep them distinct (#1188). |
| memo | unreviewed | The transfer message. "#" at the start encrypts it. |
| transfer / savings | unreviewed | |
| price feed | unreviewed | The HBD price a witness publishes. |
| proxy | unreviewed | An account that votes for witnesses on the user's behalf. |
| Resource Credits (RC) | unreviewed | |
| upvote / downvote | unreviewed | |
| vote weight / downvote power | unreviewed | A vote's percentage on the slider; the mana downvotes spend ("Downvote power: {{value}}%"). |
| follow / mute / reblog | unreviewed | |
| community | unreviewed | |
| community subscribers | unreviewed | "{{value}} subscribers", plural keys `communities.subscribers_count_*` (#1717). |
| member (community role) | unreviewed | A community role a moderator gives (`communities.member`), not a subscriber (#2127). |
| post / comment / reply | unreviewed | |
| log in / log out | unreviewed | Labels: "Login", "Logout". |
| sign-in (noun) | unreviewed | The signed-in state, as in "Your sign-in changed" (`broadcast_error.sign_in_changed`). |
| forget a saved key | unreviewed | Removes a key saved in this browser without signing out: "Forget saved key", "Forget it and sign out" (#1703). |
| passkey | unreviewed | |
| biometric unlock | unreviewed | Safe storage unlocked with a passkey (`login_form.passkey_prompt.*`). |
| This device | unreviewed | The settings section of a sign-in kept in this browser, for this site only (`this_device.*`, #2063): the lock state, the active-key question, biometric unlock and the key the session lacks. |
| pop-ups | unreviewed | The windows a browser may block, in the blocked-window messages (`login_form.passkey.*`, `google_drive_error.popup_blocked`). |
| check before active-key operations | unreviewed | The safe-storage setting asking for the password or passkey before every operation that needs the active or owner key (`active_check.*`, #1513). |
| This session (key badge) | unreviewed | Marks the keys the signed-in session signs with. |
| recovery account | unreviewed | |
| flagged account | unreviewed | An account on the hand-kept compromised list or @hive.blog's on-chain blacklist (`compromised_account*`, `reason_compromised`, #1793, #1885); the list may be wrong, so not "compromised". |
| threshold (of an authority) | unreviewed | The sum of weights a role needs: "Threshold: 2", "the threshold must be a whole number from 1 to …" (#1862). |
| weight (of a key or account in an authority) | unreviewed | "Weight: 1" (#1862). |
| app allowed to post for you (an account in the posting authority) | unreviewed | "These apps and accounts lose their permission to post for you" on a password change (#1861). |
| content | unreviewed | A post or reply body shown on a page, as in the "cannot be displayed" and "too long to be displayed" notices. |
| author (of a post) | unreviewed | The account that wrote a post, as in the search-mode descriptions (#2128). |
| gateway | unreviewed | The lite account gateway that relays lite accounts' posts and account changes; not "relay" or "server" in user text (#1912). |
| home page | unreviewed | What `/` shows; label in Settings (`settings_page.home_page`). |

## Register

Second person, plain and direct ("Your vote", "Enter your active key").
Gender-neutral. Sentence case for messages and descriptions; short labels
and buttons often use title case ("Power Up", "Decline Payout") — keep the
form a sibling label already uses.

## Plural forms

Categories: `one`, `other`.

| Category | Example |
|---|---|
| one | 1 voter / +1 vote after payout (not counted) |
| other | 0 voters, 5 voters / +5 votes after payout (not counted) |

Every count shown to the user goes through a plural key with `{{count}}`,
even in English, so the other locales get their own categories (#1188).

## Numbers, dates and times

- Decimal point, comma grouping: "1,234.5", "12,000.000 HBD".
- Abbreviated amounts: "651.7K", "1.23M", "12K" (trailing zeros dropped,
  #1684).
- Dates: "May 15, 2026" (`Intl.DateTimeFormat`).
- Times: 12-hour, "2:05 PM".
- Relative times from `Intl.RelativeTimeFormat`: "5 hours ago", "yesterday";
  narrow "5h ago".
- Percent: "12.5%".

## Untranslated names

Hive, Hive Keychain, HiveAuth, Hivesigner, PeakVault, MetaMask, Google Drive,
Hive Bridge, Hive Wallet, Ecency, PeakD, Hive.blog, Hive.io, Hivebuzz,
Blocktrades, Ionomy, OpenHive; FAQ, NSFW, RC, DHF, CSV, API; HIVE, HBD, HP,
HIVE POWER, HIVE DOLLARS. These names stay as they
are in every locale (`identicalToEnglishAllowed` in
`scripts/check-blog-translations.js` and `scripts/check-wallet-translations.js`
lists the keys that may equal English). The ESLint guard against hard-coded
text (`packages/eslint-config-custom/untranslated-names.js`) lets
these names stand alone in source.
