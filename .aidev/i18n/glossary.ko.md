# Glossary: Korean (ko)

Applies to `apps/blog/locales/ko/common_blog.json`,
`apps/wallet/locales/ko/common_wallet.json` and
`packages/smart-signer/locales/ko/smart-signer.json`. Status values and how to
use this file: `.aidev/i18n/README.md`.

No native speaker has reviewed the Korean strings yet (they were added in
#1207), so every term is `unreviewed`: the rendering the locale files use
most as of 2026-11-19. `scripts/korean-translations.test.js` checks their
markup and plural keys, not their wording.

## Terms

| English | Korean | Status | Notes |
|---|---|---|---|
| Safe Storage | 안전 저장소 | unreviewed | Every string since #1698. |
| Hive Keychain / Keychain | Hive Keychain / Keychain | unreviewed | Product name: "Keychain 사용". |
| witness / witnesses | 증인 | unreviewed | 36 of 37 strings. |
| voters | 투표자 | unreviewed | |
| proposal / proposals | 제안 | unreviewed | |
| Unfunded | 미지급 | unreviewed | "not funded" is 지원 안 됨, "never funded" 지원받은 적 없음; a reviewer should decide whether the label should say 미지원 to match them. |
| Up to … left | 최대 <amount/> 남음 | unreviewed | |
| refund (proposal) | 환불 | unreviewed | |
| delegation / delegate | 위임 / 위임하기 | unreviewed | 33 of 33 strings. |
| power up / power down | 파워 업 / 파워 다운 | unreviewed | |
| HIVE, HBD, HIVE POWER, HP | unchanged | unreviewed | Token symbols. |
| VESTS | unchanged | unreviewed | Token symbol of vesting shares, which power down and delegation sign (#1947). |
| this site's server | 이 사이트의 서버 | unreviewed | The app's own server, as against the API node the user picked; the wallet's strings use it too (#1944, #1947, #1975). |
| payout / after payout | 지급 / 지급 후 | unreviewed | 21 of 23 strings. |
| rewards / claim rewards | 보상 / 보상 받기 | unreviewed | |
| curation rewards | 큐레이션 보상 | unreviewed | |
| beneficiary | 수혜자 | unreviewed | |
| post draft / post template | 임시 저장 글 / 템플릿 | unreviewed | The post editor says 임시 저장 글; lite-account strings say 초안 (#1847). |
| posting / active / owner / memo key | 포스팅 키 / 액티브 키 / 소유자 키 / 메모 키 | unreviewed | |
| Keys & Permissions / Authorities | 키 및 권한 / 계정 권한 | unreviewed | |
| memo | 메모 | unreviewed | |
| transfer | 송금 | unreviewed | |
| savings | 저축 | unreviewed | |
| price feed | 가격 피드 | unreviewed | |
| proxy | 프록시 | unreviewed | |
| Resource Credits (RC) | 리소스 크레딧(RC) | unreviewed | |
| vote / upvote / downvote | 보팅 / 업보팅 / 다운보팅 | unreviewed | Hive community usage; "voters" stays 투표자. |
| vote weight / downvote power | 보팅 가중치 / 다운보팅 파워 | unreviewed | The blog's manabar says 비추천력. |
| follow / mute | 팔로우 / 뮤트 | unreviewed | |
| reblog | 리블로그 | unreviewed | |
| community | 커뮤니티 | unreviewed | |
| community subscribers | 구독자; "구독자 {{value}}명" | unreviewed | #1717 |
| member (community role) | 멤버 | unreviewed | A community role a moderator gives (`communities.member`), not a subscriber (#2127). |
| post / comment / reply | 게시물 / 댓글 / 답글 | unreviewed | |
| wallet | 지갑 | unreviewed | |
| log in / log out | 로그인 / 로그아웃 | unreviewed | |
| sign-in (noun) | 로그인 | unreviewed | State: "로그인 상태" (`broadcast_error.sign_in_changed`). |
| forget a saved key | 저장된 키 지우기 | unreviewed | As the existing "…지워집니다": "지우고 로그아웃" (#1703). |
| password | 비밀번호 | unreviewed | |
| master password | 마스터 비밀번호 | unreviewed | |
| passkey | 패스키 | unreviewed | |
| passkey signer (signer site) | 서명 서비스 | unreviewed | As the blog's `lite_account.passkey.*` signer strings (`pick_signer`, `signer_not_configured`, #1893). |
| biometric unlock | 생체 인식 잠금 해제 | unreviewed | As in `login_form.passkey_prompt.*`. |
| this device | 이 기기 | unreviewed | The settings section of a sign-in kept in this browser (`this_device.title`, #2063), as "on this device" in `passkey_unlock.*`. |
| pop-ups | 팝업 | unreviewed | The windows a browser may block, in the blocked-window messages (`login_form.passkey.*`, `google_drive_error.popup_blocked`). |
| password manager | 비밀번호 관리자 | unreviewed | `passkey_unlock.turn_off_description` (#1774). Turning biometric unlock off: "생체 인식 잠금 해제 끄기". |
| show password / show key (eye button) | 비밀번호 표시 / 키 표시 | unreviewed | The button's accessible name, unchanged while pressed: `aria-pressed` tells whether the value shows (#1831). |
| choose account (account list button) | 계정 선택 | unreviewed | Accessible name of the chevron opening the stored accounts (#1831). |
| check before active-key operations | 액티브 키 작업마다 확인; "비밀번호나 패스키로 확인하세요" | unreviewed | `active_check.*`, `password_form.active_check_*` (#1513). |
| market / interest | 마켓 / 이자 | unreviewed | |
| this session (key badge) | 이 세션 | unreviewed | |
| recovery account | 복구 계정 | unreviewed | |
| witness owner (witness list) | 운영자 | unreviewed | "운영자: @gtg" (#1698); not 작성자 (author). |
| notification / notifications | 알림 | unreviewed | Toast announcement label "알림" (#1739). |
| Hive core (API set) | Hive 코어 | unreviewed | API-set title (#1747); the API names in brackets (database, condenser, broadcast) stay English. |
| lite accounts | 라이트 계정 | unreviewed | As in the lite-account strings; API-set title (#1747). |
| gateway (lite account gateway) | 게이트웨이 | unreviewed | The lite account gateway, as in the lite-account strings (`not_relayed`, `graduation.errors.*`); `gateway_mismatch` (#1912). |
| posting authority (of a lite account) | 포스팅 권한 | unreviewed | The gateway's `auth_failed` on an edit or delete (#1777). |
| Balance API | 잔액 API | unreviewed | API-set title (#1747). Bridge, Hivemind REST, HAfAH and HiveSense are API names, not translated. |
| For You feed | 추천 피드 | unreviewed | As in the For You feed strings; API-set title (#1747). |
| home page | 홈 | unreviewed | What `/` shows; label in Settings (`settings_page.home_page`). |
| API node / API set panel | 노드; API 계열 | unreviewed | /healthchecker (#1725): "API 계열별 API 서버", node states "사용 가능", "지원 안 함", "다운", "알 수 없음", "성능 저하"; "자동 선택", "기본값", "사용 중". |
| no backend; health check (reason beside a node, /healthchecker) | API를 제공하는 서버 없음; 상태 점검에서 예상치 못한 응답 | unreviewed | #2096: `api_sets.reasons`. A reason stands beside the node's state, so it is a fragment without a final full stop; "HTTP 404" and paths stay as they are. |
| flagged account | 신고된 계정 | unreviewed | The hand-kept compromised list and @hive.blog's on-chain blacklist (#1793, #1885); phishing 피싱, scam 사기. |
| weight threshold (authority) | 임계값 | unreviewed | As the Authorities page: „임계값: 2”, „임계값은 …까지의 정수” (#1862). |
| weight (of a key or account in an authority) | 가중치 | unreviewed | „가중치: 1” (#1862). |
| app allowed to post for you (an account in the posting authority) | 나를 대신해 게시할 수 있는 앱과 계정 | unreviewed | Password change (#1861). |
| content | 콘텐츠 | unreviewed | A post or reply body shown on a page, as in the “cannot be displayed” and “too long to be displayed” notices. Most frequent rendering in the post notices. |
| author (of a post) | 작성자 | unreviewed | The account that wrote a post, as in the search-mode descriptions (#2128). |
| block explorer | 블록 탐색기 | unreviewed | "블록 탐색기에서 열기" (#1954). |
| recipient suggestions (listbox name) | 받는 사람 추천 | unreviewed | Accessible name of the wallet's recipient suggestion list (#1965). |
| Write / Preview (post editor tabs) | 작성 / 미리보기 | unreviewed | Tabs of the post editor on a phone (#2029). |

## Register

Polite formal endings: statements in -습니다/-ㅂ니다, requests in -하세요
("…가 초기화됩니다", "…를 입력하세요"). Labels and buttons are nouns
("보상 받기", "뮤트 해제").

## Plural forms

One category, `other`; `key_one` may be omitted where `key_other` exists
(`scripts/korean-translations.test.js`). Use a counter: "{{count}}건",
"{{count}}명".

| Category | Example |
|---|---|
| other | +지급 후 보팅 1건 (집계되지 않음) / 5시간 전 |

## Numbers, dates and times

- Decimal point, comma grouping: "1,234.5".
- Abbreviated amounts: the app's K/M suffix, "651.7K" (not 만).
- Dates: "2026. 5. 15.", long "2026년 5월 15일".
- Times: 12-hour with 오전/오후, "오후 2:05".
- Relative times (`Intl.RelativeTimeFormat`): "5시간 전", "어제".
- Percent: "12.5%".

## Untranslated names

Hive, Hive Keychain, HiveAuth, Hivesigner, PeakVault, MetaMask, Google Drive,
Hive Bridge, Ecency, PeakD, Hive.blog, Blocktrades, Ionomy, OpenHive; FAQ,
NSFW, RC, DHF, API; HIVE, HBD, HP, HIVE POWER.

## Known drift

None known. The #1698 review fixed the drift listed here before.
