# Glossary: Russian (ru)

Applies to `apps/blog/locales/ru/common_blog.json`,
`apps/wallet/locales/ru/common_wallet.json` and
`packages/smart-signer/locales/ru/smart-signer.json`. Status values and how to
use this file: `.aidev/i18n/README.md`.

No native speaker has reviewed the Russian strings yet, so every term is
`unreviewed`: the rendering the locale files use most as of 2026-11-19. The
`agreed` rows were decided for #1727 after comparing hive.blog, the Hive
wallet, Ecency and PeakD; a native speaker may still refine them.

## Terms

| English | Russian | Status | Notes |
|---|---|---|---|
| Safe Storage | безопасное хранилище | unreviewed | Label "Безопасное хранилище". Every string since #1698. |
| Hive Keychain / Keychain | Hive Keychain / Keychain | unreviewed | Product name: "Использовать Keychain". |
| witness / witnesses | свидетель / свидетели | agreed (#1727) | Everywhere, wallet and blog: "Проголосовать за свидетелей", "Топ свидетелей", "голос за свидетеля @{{witness}}". As Ecency. Never "делегат" (a Golos-era term that collides with delegation, "делегирование") or "валидатор". |
| voters | проголосовавшие | unreviewed | A counted list counts votes: "1 голос", "3 голоса", "5 голосов". |
| proposal / proposals | предложение / предложения | unreviewed | |
| Unfunded | Не профинансировано; phone "Не профин." | unreviewed | |
| Up to … left | Осталось до <amount/> | unreviewed | Needs review: the Polish tester rejected the same wording ("Pozostało do") as reading wrongly (#1663). |
| refund (proposal) | возврат | unreviewed | |
| delegation / delegate | делегирование / делегировать | unreviewed | "Делегирования", "Делегировать". |
| power up / power down | Увеличить Силу Голоса / Уменьшить Силу Голоса | unreviewed | |
| HIVE, HBD, HIVE POWER, HP | unchanged | unreviewed | Token symbols. |
| VESTS | unchanged | unreviewed | Token symbol of vesting shares, which power down and delegation sign (#1947). |
| this site's server | сервер этого сайта | unreviewed | The app's own server, as against the API node the user picked; the wallet's strings use it too (#1944, #1947, #1975). |
| payout / after payout | выплата / после выплаты | unreviewed | 22 of 23 strings. |
| rewards / claim rewards | вознаграждения / Получить вознаграждения | unreviewed | "вознаграждение" in 30 of 48 strings, "награда" in 15. |
| curation rewards | кураторские вознаграждения | unreviewed | |
| beneficiary | бенефициар | unreviewed | |
| post draft / post template | черновик / шаблон | unreviewed | #1847 |
| posting / active / owner / memo key | ключ публикации / активный ключ / ключ владельца / ключ MEMO | unreviewed | |
| Keys & Permissions / Authorities | Ключи и разрешения / Полномочия | unreviewed | |
| memo | заметка | unreviewed | The transfer field. |
| transfer | перевод / перевести | unreviewed | |
| savings | сберегательный счёт | unreviewed | |
| price feed | ценовой фид | unreviewed | "Курс не опубликован". |
| proxy | прокси | unreviewed | |
| Resource Credits (RC) | ресурсные кредиты (RC) | unreviewed | |
| upvote / downvote | голос за / голос против | unreviewed | |
| vote weight / downvote power | вес голоса / сила голоса против | unreviewed | |
| follow / mute | подписаться / заглушить | unreviewed | Mute: 20 of 31 strings use "заглуш-", 6 "скрыть". |
| reblog | репост; button "Поделиться" | unreviewed | |
| community | сообщество | unreviewed | |
| community subscribers | подписчики; "1 подписчик", "3 подписчика", "5 подписчиков" | unreviewed | Plural keys `communities.subscribers_count_*` (#1717). |
| member (community role) | участник, участники | unreviewed | A community role a moderator gives (`communities.member`), not a subscriber (#2127). |
| post / comment / reply | пост / комментарий / ответ | unreviewed | "пост" in 92 of 114 strings. |
| wallet | кошелёк | unreviewed | |
| log in / log out | Войти / Выйти | unreviewed | |
| sign-in (noun) | вход | unreviewed | The signed-in state, as in "Your sign-in changed" (`broadcast_error.sign_in_changed`). |
| forget a saved key | забыть сохранённый ключ | unreviewed | As the existing "он будет забыт": "Забыть и выйти" (#1703). |
| password | пароль | unreviewed | |
| master password | основной пароль | unreviewed | |
| passkey | ключ доступа | unreviewed | |
| passkey signer (signer site) | сервис подписи | unreviewed | As the blog's `lite_account.passkey.*` signer strings (`pick_signer`, `signer_not_configured`, #1893). |
| biometric unlock | биометрическая разблокировка | unreviewed | As in `login_form.passkey_prompt.*`. |
| this device | это устройство | unreviewed | The settings section of a sign-in kept in this browser (`this_device.title`, #2063), as "on this device" in `passkey_unlock.*`. |
| pop-ups | всплывающие окна | unreviewed | The windows a browser may block, in the blocked-window messages (`login_form.passkey.*`, `google_drive_error.popup_blocked`). |
| password manager | менеджер паролей | unreviewed | `passkey_unlock.turn_off_description` (#1774). Turning biometric unlock off: «Выключить биометрическую разблокировку». |
| show password / show key (eye button) | Показать пароль / Показать ключ | unreviewed | The button's accessible name, unchanged while pressed: `aria-pressed` tells whether the value shows (#1831). |
| choose account (account list button) | Выбрать аккаунт | unreviewed | Accessible name of the chevron opening the stored accounts (#1831). |
| check before active-key operations | Спрашивать перед каждой операцией с активным ключом; «Подтвердите паролем или ключом доступа» | unreviewed | `active_check.*`, `password_form.active_check_*` (#1513). |
| market / interest | биржа / проценты | unreviewed | |
| this session (key badge) | Эта сессия | unreviewed | |
| recovery account | аккаунт восстановления | unreviewed | |
| unmute | снять заглушение | unreviewed | Buttons "Заглушить" / "Снять заглушение" (#1698). |
| notification / notifications | уведомление / уведомления | unreviewed | Toast announcement label "Уведомление", region "Уведомления ({hotkey})" (#1739). |
| Hive core (API set) | Ядро Hive | unreviewed | API-set title (#1747); the API names in brackets (database, condenser, broadcast) stay English. |
| lite accounts | лайт-аккаунты | unreviewed | As in the lite-account strings; API-set title (#1747). |
| gateway (lite account gateway) | шлюз | unreviewed | The lite account gateway, as in the lite-account strings (`not_relayed`, `graduation.errors.*`); `gateway_mismatch` (#1912). |
| posting authority (of a lite account) | полномочия публикации | unreviewed | The gateway's `auth_failed` on an edit or delete (#1777). |
| Balance API | API балансов | unreviewed | API-set title (#1747). Bridge, Hivemind REST, HAfAH and HiveSense are API names, not translated. |
| For You feed | лента «Для вас» | unreviewed | As in the For You feed strings; API-set title (#1747). |
| home page | главная страница | unreviewed | What `/` shows; label in Settings (`settings_page.home_page`). |
| API node / API set panel | узел (API); семейство API | unreviewed | /healthchecker (#1725): «API-серверы по семействам API», node states «доступен», «не поддерживается», «недоступен», «неизвестно», «работает с перебоями»; «Автоматический выбор», «По умолчанию», «Используется». |
| no backend; health check (reason beside a node, /healthchecker) | нет сервера, обслуживающего API; неожиданный ответ при проверке узла | unreviewed | #2096: `api_sets.reasons`. A reason stands beside the node's state, so it is a fragment without a final full stop; "HTTP 404" and paths stay as they are. |
| flagged account | отмеченный аккаунт | unreviewed | The hand-kept compromised list and @hive.blog's on-chain blacklist (#1793, #1885); phishing фишинг. |
| weight threshold (authority) | порог | unreviewed | As the Authorities page: „Порог: 2”, „порог должен быть целым числом” (#1862). |
| weight (of a key or account in an authority) | вес | unreviewed | „Вес: 1” (#1862). |
| app allowed to post for you (an account in the posting authority) | приложения и аккаунты, которым разрешено публиковать от вашего имени | unreviewed | Password change (#1861). |
| content | контент | unreviewed | A post or reply body shown on a page, as in the “cannot be displayed” and “too long to be displayed” notices. Most frequent rendering in the post notices. |
| author (of a post) | автор | unreviewed | The account that wrote a post, as in the search-mode descriptions (#2128). |
| block explorer | обозреватель блоков | unreviewed | "Открыть в обозревателе блоков" (#1954). |
| recipient suggestions (listbox name) | Подсказки получателей | unreviewed | Accessible name of the wallet's recipient suggestion list (#1965). |
| Write / Preview (post editor tabs) | Редактор / Предпросмотр | unreviewed | Tabs of the post editor on a phone (#2029). |

## Register

Formal "вы". Lower case "вы", "ваш" is the more frequent form (104 "вы"
against 90 "Вы"); pick one per string and do not mix within a screen.

Write "ё" where it belongs ("ещё", "кошелёк"): most strings already do (34
"ещё" against 3 "еще").

## Plural forms

Categories: `one`, `few`, `many`, `other` (`other` is for fractions).

| Category | Numbers | Example |
|---|---|---|
| one | 1, 21, 31, … | 1 голос |
| few | 2–4, 22–24, … | 3 голоса |
| many | 0, 5–20, 25–30, … | 5 голосов |
| other | 1,5 | 1,5 голоса |

## Numbers, dates and times

- Decimal comma, no-break space grouping: "1 234,5".
- Abbreviated amounts: the app's K/M suffix with the decimal comma, "651,7K".
- Dates: "15 мая 2026 г." (`Intl.DateTimeFormat`).
- Times: 24-hour, "14:05".
- Relative times (`Intl.RelativeTimeFormat`): "5 часов назад", "вчера". Where
  CLDR's narrow form marks the past only with a minus sign, the app uses the
  short form: "47 мин. назад" (#1645).
- Percent: "12,5 %".

## Untranslated names

Hive, Hive Keychain, HiveAuth, Hivesigner, PeakVault, MetaMask, Google Drive,
Hive Bridge, Ecency, PeakD, Hive.blog, Blocktrades, Ionomy, OpenHive; FAQ,
NSFW, RC, DHF, API; HIVE, HBD, HP, HIVE POWER, MEMO.

## Known drift

Strings that do not follow the glossary yet:

- "е" for "ё" in inflected forms (#1698 fixed the bare words "Кошелёк", "счёт", "ещё").
