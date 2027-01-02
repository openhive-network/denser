# Glossary: Italian (it)

Applies to `apps/blog/locales/it/common_blog.json`,
`apps/wallet/locales/it/common_wallet.json` and
`packages/smart-signer/locales/it/smart-signer.json`. Status values and how to
use this file: `.aidev/i18n/README.md`.

No native speaker has reviewed the Italian strings yet, so every term is
`unreviewed`: the rendering the locale files use most as of 2026-11-19. The
`agreed` rows were decided for #1727 after comparing hive.blog, the Hive
wallet, Ecency and PeakD; a native speaker may still refine them.

## Terms

| English | Italian | Status | Notes |
|---|---|---|---|
| Safe Storage | archivio sicuro | unreviewed | Masculine: "nell'archivio sicuro", "Usa l'archivio sicuro"; label "Archivio sicuro" (#1698). |
| Hive Keychain / Keychain | Hive Keychain / Keychain | unreviewed | Product name: "Usa Keychain". |
| witness / witnesses | witness | agreed (#1727) | Kept in English, as hive.blog, the Hive wallet and Ecency mobile do: "Witness". Not "testimone". |
| voters | votanti | unreviewed | |
| proposal / proposals | proposta / proposte | unreviewed | |
| Unfunded | Non finanziato; phone "Non finanz." | unreviewed | |
| Up to … left | Fino a <amount/> rimanenti | unreviewed | |
| refund (proposal) | rimborso | unreviewed | |
| delegation / delegate | delega / delegare | unreviewed | "Deleghe", button "Delega". |
| power up / power down | Fai Power Up / Fai Power Down | unreviewed | |
| HIVE, HBD, HIVE POWER, HP | unchanged | unreviewed | Token symbols. |
| VESTS | unchanged | unreviewed | Token symbol of vesting shares, which power down and delegation sign (#1947). |
| this site's server | il server di questo sito | unreviewed | The app's own server, as against the API node the user picked; the wallet's strings use it too (#1944, #1947, #1975). |
| payout / after payout | pagamento / dopo il pagamento | unreviewed | 23 of 23 strings. |
| rewards / claim rewards | ricompense / Riscatta ricompense | unreviewed | |
| curation rewards | ricompense da curatore | unreviewed | |
| beneficiary | beneficiario | unreviewed | |
| post draft / post template | bozza / modello | unreviewed | #1847 |
| posting / active / owner / memo key | chiave di pubblicazione / chiave attiva / chiave Owner / chiave Memo | unreviewed | Owner is a tie: 10 strings "Owner", 10 "proprietario". |
| Keys & Permissions / Authorities | Chiavi e permessi / Autorità | unreviewed | |
| memo | memo | unreviewed | |
| transfer | trasferire / trasferimento | unreviewed | |
| savings | risparmi | unreviewed | |
| price feed | feed del prezzo | unreviewed | |
| proxy | proxy | unreviewed | |
| Resource Credits (RC) | Crediti Risorse (RC) | unreviewed | |
| upvote / downvote | voto positivo / voto negativo | unreviewed | |
| vote weight / downvote power | peso del voto / potere di voto negativo | unreviewed | |
| follow / mute | seguire / silenziare | unreviewed | Mute: 27 of 31 strings use "silenzia-". |
| reblog | ricondividere ("Ricondividi") | unreviewed | |
| community | comunità | unreviewed | |
| community subscribers | iscritti | unreviewed | #1717 |
| member (community role) | membro | unreviewed | A community role a moderator gives (`communities.member`), not a subscriber (#2127). |
| post / comment / reply | post / commento / risposta | unreviewed | "post" in 93 of 114 strings. |
| wallet | portafoglio | unreviewed | 24 strings; 18 keep "wallet". |
| log in / log out | Accedi / Esci | unreviewed | |
| sign-in (noun) | accesso | unreviewed | The signed-in state, as in "Your sign-in changed" (`broadcast_error.sign_in_changed`). |
| forget a saved key | dimenticare la chiave salvata | unreviewed | "Dimentica la chiave salvata", "Dimenticala ed esci" (#1703). |
| password | password | unreviewed | |
| master password | password principale | unreviewed | |
| passkey | passkey | unreviewed | Kept as the product term. |
| passkey signer (signer site) | firmatario | unreviewed | As the blog's `lite_account.passkey.*` signer strings (`pick_signer`, `signer_not_configured`, #1893). |
| biometric unlock | sblocco biometrico | unreviewed | As in `login_form.passkey_prompt.*`. |
| this device | questo dispositivo | unreviewed | The settings section of a sign-in kept in this browser (`this_device.title`, #2063), as "on this device" in `passkey_unlock.*`. |
| pop-ups | popup | unreviewed | The windows a browser may block, in the blocked-window messages (`login_form.passkey.*`, `google_drive_error.popup_blocked`). |
| password manager | gestore di password | unreviewed | `passkey_unlock.turn_off_description` (#1774). Turning biometric unlock off: "Disattiva lo sblocco biometrico". |
| show password / show key (eye button) | Mostra password / Mostra chiave | unreviewed | The button's accessible name, unchanged while pressed: `aria-pressed` tells whether the value shows (#1831). |
| choose account (account list button) | Scegli account | unreviewed | Accessible name of the chevron opening the stored accounts (#1831). |
| check before active-key operations | Chiedi prima di ogni operazione con la chiave attiva; "Conferma con la password o la passkey" | unreviewed | `active_check.*`, `password_form.active_check_*` (#1513). |
| market / interest | mercato / interessi | unreviewed | |
| this session (key badge) | Questa sessione | unreviewed | |
| recovery account | account di recupero | unreviewed | |
| unmute | riattiva | unreviewed | Button "Riattiva", as `communities.unmute_post_comment` (#1698). |
| notification / notifications | notifica / notifiche | unreviewed | Toast announcement label "Notifica", region "Notifiche ({hotkey})" (#1739). |
| Hive core (API set) | Nucleo di Hive | unreviewed | API-set title (#1747); the API names in brackets (database, condenser, broadcast) stay English. |
| lite accounts | account lite | unreviewed | As in the lite-account strings; API-set title (#1747). |
| gateway (lite account gateway) | gateway (m.) | unreviewed | The lite account gateway, as in the lite-account strings (`not_relayed`, `graduation.errors.*`); `gateway_mismatch` (#1912). |
| posting authority (of a lite account) | autorità di pubblicazione | unreviewed | The gateway's `auth_failed` on an edit or delete (#1777). |
| Balance API | API dei saldi | unreviewed | API-set title (#1747). Bridge, Hivemind REST, HAfAH and HiveSense are API names, not translated. |
| For You feed | feed Per te | unreviewed | As in the For You feed strings; API-set title (#1747). |
| home page | homepage | unreviewed | What `/` shows; label in Settings (`settings_page.home_page`). |
| API node / API set panel | nodo (API); famiglia di API | unreviewed | /healthchecker (#1725): "Server API per famiglia di API", node states "idoneo", "non supportato", "non raggiungibile", "sconosciuto", "degradato"; "Scelta automatica", "Predefinito", "In uso". |
| no backend; health check (reason beside a node, /healthchecker) | nessun server fornisce l'API; risposta inattesa a un controllo dello stato | unreviewed | #2096: `api_sets.reasons`. A reason stands beside the node's state, so it is a fragment without a final full stop; "HTTP 404" and paths stay as they are. |
| flagged account | account segnalato | unreviewed | The hand-kept compromised list and @hive.blog's on-chain blacklist (#1793, #1885); phishing kept as "phishing". |
| weight threshold (authority) | soglia | unreviewed | As the Authorities page: „Soglia: 2”, „la soglia deve essere un numero intero” (#1862). |
| weight (of a key or account in an authority) | peso | unreviewed | „Peso: 1” (#1862). |
| app allowed to post for you (an account in the posting authority) | app e account autorizzati a pubblicare per te | unreviewed | Password change (#1861). |
| content | contenuto | unreviewed | A post or reply body shown on a page, as in the “cannot be displayed” and “too long to be displayed” notices. Most frequent rendering in the post notices. |
| author (of a post) | autore | unreviewed | The account that wrote a post, as in the search-mode descriptions (#2128). |
| block explorer | esploratore di blocchi | unreviewed | "Apri nell'esploratore di blocchi" (#1954). |
| recipient suggestions (listbox name) | Suggerimenti di destinatari | unreviewed | Accessible name of the wallet's recipient suggestion list (#1965). |
| Write / Preview (post editor tabs) | Scrivi / Anteprima | unreviewed | Tabs of the post editor on a phone (#2029). |

## Register

Informal "tu": "Rimuovendo il tuo voto azzererai le tue ricompense" (no "Lei"
forms).

## Plural forms

Categories: `one`, `many`, `other`.

| Category | Numbers | Example |
|---|---|---|
| one | 1 | 1 votante |
| many | 1 000 000, 2 000 000, … | 1 000 000 di votanti |
| other | 0, 2–999 999, fractions | 5 votanti |

## Numbers, dates and times

- Decimal comma, period grouping from five digits: "1234,5",
  "1.234.567,891".
- Abbreviated amounts: the app's K/M suffix with the decimal comma, "651,7K".
- Dates: "15 mag 2026", long "15 maggio 2026". Month names lower case.
- Times: 24-hour, "14:05".
- Relative times (`Intl.RelativeTimeFormat`): "5 ore fa", "ieri".
- Percent: "12,5%".

## Untranslated names

Hive, Hive Keychain, HiveAuth, Hivesigner, PeakVault, MetaMask, Google Drive,
Hive Bridge, Ecency, PeakD, Hive.blog, Blocktrades, Ionomy, OpenHive; FAQ,
NSFW, RC, DHF, API; HIVE, HBD, HP, HIVE POWER; Witness, passkey, post, blog,
feed, backup.

## Known drift

None known. #1727 settled the witness term listed here before.
