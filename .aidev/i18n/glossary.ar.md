# Glossary: Arabic (ar)

Applies to `apps/blog/locales/ar/common_blog.json` and
`packages/smart-signer/locales/ar/smart-signer.json`: the wallet does not ship
Arabic. Status values and how to use this file:
`.aidev/i18n/README.md`.

No native speaker has reviewed the Arabic strings yet, so every term is
`unreviewed`: the rendering the locale file uses most as of 2026-11-19.
Wallet-only terms (refund, savings, price feed, proxy, authorities) have no
Arabic string yet; add them here when the first one is written.

## Terms

| English | Arabic | Status | Notes |
|---|---|---|---|
| Safe Storage | التخزين الآمن | unreviewed | 14 of 14 strings. |
| Hive Keychain / Keychain | Hive Keychain / Keychain | unreviewed | Product name: "استخدام Keychain". |
| witness / witnesses | الشهود | unreviewed | Navigation link only. |
| voters | المصوتون | unreviewed | |
| vote count | صوت; "صوت واحد", "صوتان", "5 أصوات", "11 صوتًا", "100 صوت" | unreviewed | Plural keys `cards.post_card.votes_count_*` and `post_content.footer.votes_count_*` (#1930); one and two carry no numeral, the word names the count (#1970). |
| proposal / proposals | الاقتراحات | unreviewed | Navigation link only. |
| delegation | تفويض | unreviewed | "جارٍ تفويض أرصدة الموارد". |
| power up | زيادة الطاقة | unreviewed | "زيادة الطاقة بنسبة 100%". |
| HIVE, HBD, HIVE POWER, HP | unchanged | unreviewed | Token symbols, written left to right inside the sentence: "Hive Power بنسبة 100%". |
| payout / after payout | الدفع / بعد الدفع | unreviewed | 14 of 20 strings: "+{{count}} صوت بعد الدفع (غير محتسب)", "رفض الدفعة". |
| rewards | المكافآت | unreviewed | |
| curation rewards | مكافآت التنسيق | unreviewed | |
| beneficiary | المستفيد | unreviewed | |
| post draft / post template | مسودة / قالب | unreviewed | #1847 |
| posting / active key | مفتاح النشر / المفتاح النشط | unreviewed | |
| Resource Credits (RC) | رصيد الموارد (RC) | unreviewed | |
| upvote / downvote | التصويت الإيجابي / التصويت السلبي | unreviewed | |
| follow / mute | متابعة / كتم | unreviewed | Muted: مكتوم, المكتومة; unmute إلغاء الكتم (#1698). |
| reblog | إعادة النشر | unreviewed | |
| community | المجتمع | unreviewed | 31 of 35 strings. |
| community subscribers | المشتركون; "{{value}} مشترك" | unreviewed | Plural keys `communities.subscribers_count_*` (#1717). |
| member (community role) | العضو، الأعضاء | unreviewed | A community role a moderator gives (`communities.member`), not a subscriber (#2127). |
| subscribe (button) | اشترك | unreviewed | Imperative on the button `communities.buttons.subscribe`; the noun الاشتراك stays for the act of subscribing (#1932). |
| post / comment / reply | مشاركة / تعليق / رد | unreviewed | مشاركة in 66 of 110 strings, منشور in 30. |
| wallet | المحفظة | unreviewed | |
| log in / log out | تسجيل الدخول / تسجيل الخروج | unreviewed | |
| sign-in (noun) | تسجيل الدخول | unreviewed | The signed-in state, as in "Your sign-in changed" (`broadcast_error.sign_in_changed`). |
| password | كلمة المرور | unreviewed | |
| master password | كلمة المرور الرئيسية | unreviewed | |
| passkey | مفتاح المرور | unreviewed | |
| notification / notifications | إشعار / الإشعارات | unreviewed | Toast announcement label "إشعار", region "الإشعارات ({hotkey})" (#1739). |
| Hive core (API set) | نواة Hive | unreviewed | API-set title (#1747); the API names in brackets (database, condenser, broadcast) stay English. |
| lite accounts | الحسابات الخفيفة | unreviewed | As in the lite-account strings; API-set title (#1747). |
| gateway (lite account gateway) | البوابة | unreviewed | The lite account gateway, as in the lite-account strings (`not_relayed`, `graduation.errors.*`); `gateway_mismatch` (#1912). |
| posting authority (of a lite account) | صلاحية النشر | unreviewed | The gateway's `auth_failed` on an edit or delete (#1777). |
| Balance API | واجهة الأرصدة البرمجية | unreviewed | API-set title (#1747). Bridge, Hivemind REST, HAfAH and HiveSense are API names, not translated. |
| For You feed | موجز «لك» | unreviewed | As in the For You feed strings; API-set title (#1747). |
| home page | الصفحة الرئيسية | unreviewed | What `/` shows; label in Settings (`settings_page.home_page`). |
| API node / API set panel | عقدة؛ عائلة واجهات API | unreviewed | /healthchecker (#1725): "خوادم API حسب عائلة API"، node states "مؤهلة"، "غير مدعومة"، "متوقفة"، "غير معروفة"، "متدهورة" (feminine, agreeing with عقدة)؛ "الاختيار التلقائي"، "افتراضية"، "قيد الاستخدام". List separator "، ". |
| no backend; health check (reason beside a node, /healthchecker) | لا يوجد خادم يقدّم واجهة API; استجابة غير متوقعة أثناء فحص العقدة | unreviewed | #2096: `api_sets.reasons`. A reason stands beside the node's state, so it is a fragment without a final full stop; "HTTP 404" and paths stay as they are. |
| this site's server | خادم هذا الموقع | unreviewed | The app's own server, as against the API node the user picked: "تعذّر على خادم هذا الموقع تحميل هذا التعليق" (#1975). |
| flagged account | حساب مُبلَّغ عنه | unreviewed | The hand-kept compromised list and @hive.blog's on-chain blacklist (#1793, #1885); phishing التصيد الاحتيالي. |
| private key / owner key | المفتاح الخاص / مفتاح المالك | unreviewed | Smart-signer (#1832). "WIF" stays Latin: "مفتاح WIF". The `{{keyType}}` value stays English: "مفتاح {{keyType}}". |
| recovery account / recover the account | حساب الاسترداد / استرداد الحساب | unreviewed | Owner-history notice of the sign-in key fields (#2062). |
| authority (of a key) | صلاحية; active authority الصلاحية النشطة | unreviewed | As posting authority above; Direct Authority Mode وضع الصلاحية المباشرة (#1832). |
| sign / signature / signer | توقيع؛ وقّع; passkey signer خدمة التوقيع بمفتاح المرور | unreviewed | As the blog's lite-account signer strings (#1832). |
| transaction / block | معاملة / كتلة | unreviewed | Transaction ID معرّف المعاملة (#1832). |
| biometric unlock | الفتح البيومتري | unreviewed | Fingerprint, face or device PIN (#1832). |
| this device | هذا الجهاز | unreviewed | The settings section of a sign-in kept in this browser (`this_device.title`, #2063), as "on this device" in `passkey_unlock.*`. |
| pop-ups | النوافذ المنبثقة | unreviewed | The windows a browser may block, in the blocked-window messages (`login_form.passkey.*`, `google_drive_error.popup_blocked`). |
| memo | مذكرة | unreviewed | Transfer memo (#1832). |
| dash (character in a name) | شرطة | unreviewed | The "-" a tag may hold: "وشرطة واحدة" in `use_only_allowed_characters`, "شرطة واحدة" in `use_one_dash` (#2007); not خطوة ("step") or خطة ("plan"). |
| content | المحتوى | unreviewed | A post or reply body shown on a page, as in the "cannot be displayed" and "too long to be displayed" notices. Most frequent rendering in the post notices. |
| author (of a post) | مؤلف | unreviewed | The account that wrote a post, as in the search-mode descriptions (#2128). |
| block explorer | مستكشف الكتل | unreviewed | "فتح في مستكشف الكتل" (#1954); كتلة as in the transaction / block row, not البلوك. |
| Write / Preview (post editor tabs) | كتابة / معاينة | unreviewed | Tabs of the post editor on a phone (#2029). |

## Register

Second person masculine singular, as most strings write it (suffix ـك: 445
uses against 5 of ـكم). Modern Standard Arabic.

## Gender agreement

A template that names something with a pronoun or adjective agrees with its
gender. The sign-in method info label is "ما هو {{method}}؟" for a masculine
name (التخزين الآمن, حساب Google, وضع الصلاحية المباشرة, and the untranslated
product names) and its `label_female` form "ما هي {{method}}؟" for a feminine
one (خدمة التوقيع بمفتاح المرور). The component passes the i18next context
`female` for a method whose Arabic name is feminine (#1922); a locale that has
no `_female` form keeps its single template.

## Plural forms

Categories: `zero`, `one`, `two`, `few`, `many`, `other`; every counted key
carries all six.

| Category | Numbers | Example |
|---|---|---|
| zero | 0 | 0 ساعة |
| one | 1 | 1 ساعة |
| two | 2 | 2 ساعتان |
| few | 3–10, 103–110, … | 5 ساعات |
| many | 11–99, 111–199, … | 11 ساعة |
| other | 100–102, fractions | 100 ساعة |

The `one` and `two` forms may leave out `{{count}}` where the word names the
number: vote counts read "صوت واحد" and "صوتان", not "1 صوت" and "2 صوتان"
(#1970). The validator accepts that only for categories that cover a single
number.

## Numbers, dates and times

- The page is right to left; numbers, @accounts, URLs and token symbols stay
  left to right inside it.
- Digits: Western (0–9), as `Intl.NumberFormat('ar')` gives in the app's
  runtime: "1,234.5". Do not hard-code Arabic-Indic digits in a string.
- Abbreviated amounts: the app's K/M suffix, "651.7K".
- Dates: "15 مايو 2026".
- Times: 12-hour with ص/م, "2:05 م".
- Relative times (`Intl.RelativeTimeFormat`): "قبل 5 ساعات", "أمس".
- Percent: "12.5%".

## Untranslated names

Hive, Hive Keychain, HiveAuth, Hivesigner, PeakVault, MetaMask, Google Drive,
Hive Bridge, Ecency, PeakD, Hive.blog, Blocktrades, Ionomy, OpenHive; FAQ,
NSFW, RC, API; HIVE, HBD, HP, HIVE POWER, Hive Power.

## Known drift

None known. The #1698 review fixed the drift listed here before.
