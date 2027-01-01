# Denser Blog - Architecture Notes

## Overview

Denser is a blogging application for the Hive blockchain, built with Next.js 16 App Router, React 19, TypeScript, and TanStack React Query.

---

## 1. Tech Stack

| Category | Technology |
|----------|------------|
| Framework | Next.js 16 (App Router) |
| UI | React 19, Tailwind CSS, Radix UI, shadcn/ui pattern |
| Server State | TanStack React Query 4.x |
| Client State | Zustand |
| Blockchain | @hiveio/wax (Hive SDK) |
| i18n | i18next + react-i18next |
| Forms | React Hook Form + Zod |
| Testing | Playwright |

---

## 2. Monorepo Structure

```
denser/
├── apps/
│   └── blog/              # Main blog application
├── packages/
│   ├── @hive/ui           # Shared UI components
│   ├── @hive/transaction  # Blockchain transaction handling
│   ├── @hive/smart-signer # Multi-method signing (Keychain, HiveAuth)
│   ├── @hive/renderer     # Content rendering
│   ├── @hive/middleware   # Shared Next.js middleware
│   └── ...config packages
```

---

## 3. Routing Structure (Next.js App Router)

### Route Groups

| Route Group | URL Pattern | Purpose |
|-------------|-------------|---------|
| `(main-and-community)/` | /trending, /hot, /created, /payout | Main feeds |
| `[param]/(user-profile)/` | /@username/* | User profiles |
| `[param]/[p2]/[permlink]/` | /community/@author/post-slug | Single posts |

### Key Routes

```
/                    → redirects to /trending (via proxy)
/trending            → Trending posts feed
/hot                 → Hot posts feed
/created             → New posts feed
/@username           → User profile
/@username/posts     → User's blog posts
/@username/settings  → Account settings
/communities         → Communities listing
/search              → Search page
```

---

## 4. SSR/CSR Hybrid Pattern

### Server-Side (React Server Components)

- Layout and Page components are async by default
- Data prefetched via React Query's `prefetchQuery()`
- State dehydrated with `dehydrate(queryClient)`
- Passed to client via `<Hydrate state={...}>` wrapper

### Client-Side (`'use client'`)

- Interactive components (MainBar, VoteButton, dialogs)
- Mutations and real-time updates
- Theme switching, modals

### Hydration Pattern

```typescript
// In layout.tsx or page.tsx (server)
const queryClient = getQueryClient();
await queryClient.prefetchQuery({...});

return (
  <Hydrate state={dehydrate(queryClient)}>
    {children}
  </Hydrate>
);
```

---

## 5. Data Fetching

### Request-Level Caching (`lib/cached-api.ts`)

Uses React's `cache()` function to deduplicate API calls within a single request:

```typescript
import { cache } from 'react';

export const getPostCached = cache(async (author: string, permlink: string) => {
  return getPost(author, permlink);
});
```

**Purpose**: Prevents duplicate API calls when both `generateMetadata()` and page component need the same data.

### Anonymous Feed Cache (`lib/feed-cache.ts`)

The first page of a ranked feed (trending/hot/created/payout/muted, tag and community feeds) is cached in the server process for requests without an observer (`DEFAULT_OBSERVER`); requests with one always fetch, so a viewer's votes and mutes are never shared or stale. Stale-while-revalidate, bounded in memory, keyed by sort, tag, cursor, limit and the chain id + API node, so mainnet and mirrornet never share entries (`packages/transaction/lib/feed-cache.ts`).

| Env | Default | Meaning |
|-----|---------|---------|
| `DENSER_FEED_CACHE_TTL_S` | 30 | Seconds a feed is served without fetching; `0` turns the cache off |
| `DENSER_FEED_CACHE_STALE_S` | 30 | Seconds past the TTL it is still served while reloaded in the background |
| `DENSER_FEED_CACHE_MAX_MB` | 32 | Memory cap of all the server caches together (feed, profile and community), in UTF-8 bytes of the cached JSON; least recently used entries of any of them are dropped first |

A failed fetch is never stored. While a background reload fails the stale feed keeps being served (logged as a warning); past the stale window a failed fetch answers 503 as before. The cache is per process, so every server replica, and every worker of a container running several (`DENSER_WORKERS`, see the README), keeps its own. The pages themselves may be stored by a shared cache only as described under *Anonymous Page Responses* below.

### Anonymous Profile Cache (`lib/profile-cache.ts`)

The profile layout's server reads (account, reputation, dynamic global properties) and the first page of a profile tab's posts use the same settings and the same anonymous-only rule, keyed by read, account and the chain id + API node (`packages/transaction/lib/profile-cache.ts`). The stale window is capped at the TTL, so profile data is served at most one TTL past fresh. Each read has its own cache, but all of them, the feed cache and the community caches share one `DENSER_FEED_CACHE_MAX_MB` budget per process (`apps/blog/lib/server-cache-budget.ts`). `getProfileAccount` is also wrapped in React `cache()`, deduplicating `generateMetadata` and the layout within a request.

The sort layout's community list (`bridge.list_communities`, `getCommunityList` in `lib/community-cache.ts`) and a community page's data (`getCommunityPageData`) use the same profile-cache rules.

### Home Page (`lib/home-page.ts`)

`/` has no page of its own: `proxy.ts` rewrites it to `/trending`, or to the feed a signed-in reader chose as **Home page** in Settings (`/@<user>/feed` or `/for-you`). The choice is stored in the browser with the account's other preferences (`user-preferences-<user>`), and `HomePageSync` mirrors it to the `home_page` cookie (`<user>:<choice>`) on load, when it changes, and on sign-in, account switch and sign-out. Only a choice other than Trending has a cookie, and while there is one the `observer` cookie outlives the browser session too, as the sign-in does. The proxy uses the choice only when `observer` names the same account; anything else, a For You that is off included, is Trending. `usePathname()` stays `/` after the rewrite: client code that needs the feed shown there calls `useShownPath()`.

### Anonymous Page Responses (`packages/middleware/lib/public-cache.ts`)

A page requested without a personalizing cookie renders the same for every visitor, so the origin marks it for shared caches: `Cache-Control: public, s-maxage=30, stale-while-revalidate=60, stale-if-error=300`. Next.js keeps a `Cache-Control` the middleware set on a dynamic page; every other response keeps Next's `private, no-cache, no-store, max-age=0, must-revalidate`. The rule fails closed:

- A request with `Authorization` is never public; the middleware sends it `private, no-cache, no-store, max-age=0, must-revalidate`, which an API route may replace with its own `Cache-Control`.
- The middleware (`isPublicCacheableRequest`) marks only a GET or HEAD of a page, without an `Authorization` header, the `RSC` header, a `Next-Router-*` header or the `_rsc` query, and with no cookie outside an allow list of cookies no render reads (`<app>_login_challenge_server` and the legacy `<app>_login_challenge`, `session_uid`, `user_preferred_api_endpoint`, the retired `api-sets`, Google Analytics' `_ga`/`_ga_*`/`_gid`/`_gat*` and Cloudflare's `__cf_bm`, `_cfuvid`, `cf_clearance`, `__cflb`, `__cfruid`). Any other cookie, `*_session` (iron-session, OIDC), `observer`, `observer-no-own-lists`, `account_info` and `NEXT_LOCALE` among them, makes the response private; without them the server renders for the default observer and the default language. The page test is made on the route the request resolves to: the path is percent-decoded, repeated slashes collapsed and every leading `/public` removed (the apps' `/public/:path*` rewrite), and a route under `/api`, `/oidc` or `/.well-known` (rewritten to `/api/oidc`) or `/_next`, in any case, is not a page.
- The status is known only once the page renders: `installPublicCacheGuard` (installed by `instrumentation.ts`) sends `no-store` instead for any status other than 200, for any response that sets a cookie, and for a request with `_rsc` in its URL (Next removes `_rsc` from the URL the middleware sees).
- No page sets a cookie. The login challenge comes from `GET /api/auth/challenge` when signing starts (an HttpOnly `<app>_login_challenge_server` cookie and the JSON body, `no-store`), and `session_uid`, the log-correlation id, is set by `/api/auth/login`. Page-visit log lines show `uuid=n/a` for a browser that never logged in or whose cookie is no UUID, and `ip=unknown` for a forwarded address that is no IP address (`packages/ui/lib/log-fields.ts`, shared with the login and logout lines). The route logs a login it refuses as one line ending in `LOGIN_REFUSED`, with the status and a fixed reason (`packages/smart-signer/lib/event-logging.ts`).
- A cached copy shares its render's CSP nonce for its life (at most `s-maxage` + `stale-while-revalidate`).

A shared cache in front of the blog must not serve a stored page to a request carrying a personalizing cookie or `Authorization`: the responses do not `Vary: Cookie`.

| Env | Default | Meaning |
|-----|---------|---------|
| `DENSER_PUBLIC_CACHE_S_MAXAGE_S` | 30 | `s-maxage`; `0` marks no page public |
| `DENSER_PUBLIC_CACHE_STALE_WHILE_REVALIDATE_S` | 60 | `stale-while-revalidate` |
| `DENSER_PUBLIC_CACHE_STALE_IF_ERROR_S` | 300 | `stale-if-error` |

### React Query Configuration (`lib/react-query.ts`)

- **Server**: Creates new QueryClient per request (SSR-safe)
- **Browser**: Maintains singleton QueryClient instance
- **Default staleTime**: 60 seconds

### Hive API Layer (`packages/transaction/lib/`)

**Bridge API** (`bridge-api.ts`):
- `getPostsRanked()` - Feed posts (trending, hot, created)
- `getPost()` - Single post
- `getAccountPosts()` - User's posts
- `getDiscussion()` - Post comments
- `getCommunities()` - Community list

**Hive API** (`hive-api.ts`):
- `getAccounts()`, `getAccountFull()` - Account data
- `getFollowers()`, `getFollowing()` - Social graph
- `getActiveVotes()` - Vote data
- `getManabars()` - Voting power, RC

**Chain Service** (`chain.ts`):
- `getReadChain()`: wasm-free client (`read-client.ts`) for read-only calls — `chain.api` JSON-RPC
  and the `ExtendedRestApi` REST APIs (hivesense). Same call shape, endpoints and requests as wax
  (`wax-equivalence.test.ts`); `bridge-api.ts`, `hive-api.ts`, `hivesense-api.ts` read through it,
  so an anonymous reader never downloads `wax.common.wasm`. Its transport (`read-transport.ts`) is
  plain `fetch` and does not import `@hiveio/wax` either, so reads do not load wax's JavaScript.
- `getChain()`: singleton wrapper around WAX (Hive SDK), only for signing, broadcasting, login and
  wasm-only computation; created on the first action that needs it, never at startup, logged in or
  not. Manabars use a BigInt port of wax's math (`manabar-math.ts`) instead.
- On the server both are wrapped by `server-failover.ts`: a read-only JSON-RPC call that fails at the
  transport level is retried once on the primary node, then on the other nodes of
  `REACT_APP_ALLOWED_HIVE_API_NODES` (images host excluded), within an 8 s budget per call
- **API sets** route each API family to a node that serves it: core (`database_api`,
  `condenser_api`, broadcast), `bridge`, `lite`, hivemind REST, `balance-api`, HAfAH, hivesense and
  the For You feed (`ui/config/api-sets.ts`: per-set preferences from the `REACT_APP_*` settings and
  `REACT_APP_API_SET_PREFERENCES`). `@hiveio/healthchecker-component`'s engine decides per set; the
  failover asks the set's nodes (`routeFor`, `transaction/lib/api-sets/router.ts`) and reports each
  node's outcome back to it. The server runs one shared engine per process over the operator's nodes
  alone (`resolveServerApiSetsConfig`; `api-sets/server.ts`, installed by the instrumentation hook;
  `DENSER_API_SETS_PROBING=off` stops its probes), and routes every request through it: nothing in a
  request chooses or adds a node. The browser's catalog adds the public nodes users may pick
  (`SELECTABLE_API_NODES`, also the CSP's `connect-src`); the user's choices stay in localStorage
  (`api-sets:<app>`). The page carries the server's routes (`ApiSetsBootstrap`) to the browser, which
  puts the stored choice of a set first and runs an engine of its own only on `/healthchecker` (the
  engine bundle carries wax). `lite.*` reads go to the first node of the lite
  set that is lite-aware (`findLiteNode`).

**Initial client bundle** — the chunks a page's server HTML references must not contain wax,
hb-auth/beekeeper or the signers (fixture guard `initialChunks*.spec.ts`, PERF-CHUNKS-01..03).
Page-load code reaches them only through dynamic `import()`: the chain (`getChain()`), the
transaction service (`lazy-transaction-service.ts`), the signers (`use-lazy-signer.ts`,
`use-logout.ts`), the login dialog's form and the Google OAuth redirect handler (`next/dynamic`).
Being logged in imports none of them: `SignerProvider` hands out `loadSigner()`, and the signer
options reach the transaction service through `signer-options.ts`, so the first signing action
loads them (fixture guard `loggedInNoWasm*.spec.ts`, `loggedInVoteSigningStack.spec.ts`).
Import wax for its types only (`import type`); its enums are runtime values, so use string
literals instead (e.g. `AssetName` in `ui/lib/asset-constants.ts`).

**Primary data unreachable → HTTP 503** (`apps/blog/lib/service-unavailable.ts`):
- A server component that cannot render without its data throws `ServiceUnavailableError` when the
  fetch still fails with a transport error (feeds: `features/*/sort-page.tsx`; post page). The route's
  `error.tsx` shows the "temporarily unavailable" UI with a retry.
- `instrumentation.ts` turns that render's 500 into `503` + `Retry-After` (App Router has no API for a
  503). It only works for routes that have not started streaming when the page throws, i.e. without a
  `loading.tsx` above the page; a streamed route keeps its 200.
- Never swallow such a failure into a 200 with a loading skeleton: crawlers index it as empty.
- A render's reads share one read deadline, `DENSER_RENDER_READ_DEADLINE_S` (default 10 s, counted
  from its first read; `apps/blog/lib/render-deadline.ts`) on top of each call's own failover budget.
  Past it no failover call starts an attempt, running requests are aborted, and the read fails with
  `ReadDeadlineError`, a transport error, so the page answers 503 as above. A request waiting on a
  shared server-cache load stops waiting at its own deadline; the load runs outside every render's
  deadline and keeps its own load timeout for the other waiters and the cache.

---

## 6. State Management

### Zustand Store (`store/app.ts`)

Intentionally minimal - only essential client state:

```typescript
interface AppState {
  currentProfile: FullAccount | null;       // Logged-in user
  currentProfileKeyType: KeyType | null;    // Key type for signing
  lastReadNotificationDate: number;         // Notification tracking
}
```

**All server data is managed by React Query, not Zustand.**

### React Query

- Caching and automatic invalidation
- Pagination with infinite queries
- Optimistic updates for mutations

---

## 7. Providers Hierarchy (`features/layouts/providers.tsx`)

```
QueryClientProvider (React Query)
  └── ThemeProvider (next-themes)
      └── SignerProvider (@smart-signer)
          └── LoggedUserProvider (vote context)
              └── ModalContainer + Toaster
                  └── {children}
```

---

## 8. Authentication Flow

### 1. Login Dialog (`components/dialog-login.tsx`)

- Uses `@smart-signer/components/auth/form`
- Prefers posting keys: `preferredKeyTypes={[KeyType.posting]}`
- Supports multiple auth methods: Keychain, HiveAuth, etc.

### 2. Server-side (`lib/auth-utils.ts`)

```typescript
export function getObserverFromCookies(): string {
  // Extracts username from AUTH_PROOF_COOKIE_NAME
  // Returns username or DEFAULT_OBSERVER
}
```

### 3. Client-side

```typescript
import { useUserClient } from '@smart-signer/hooks';

const { user } = useUserClient();
```

---

## 9. Transaction Service

All blockchain operations use centralized service from `@transaction/index`. Client components
import it through `@transaction/lib/lazy-transaction-service`, which loads `@transaction/index`
(wax, the signers, workerbee) on the first call:

```typescript
import { transactionService } from '@transaction/lib/lazy-transaction-service';

// Voting
await transactionService.upVote(author, permlink, weight, { observe: true });
await transactionService.downVote(author, permlink, weight, { observe: true });

// Social
await transactionService.follow(username, { observe: true });
await transactionService.mute(username, { observe: true });

// Content
await transactionService.comment(parentAuthor, parentPermlink, body, {...});
```

---

## 10. Mutation Pattern

Standard pattern with staggered cache invalidation:

```typescript
const mutation = useMutation({
  mutationFn: async (params) => {
    return transactionService.someAction(params, { observe: true });
  },
  onSuccess: () => {
    // Immediate feedback to user
    toast.success('Action completed');

    // Staggered invalidation for smooth UX
    setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: ['primaryData'] });
    }, 3000);
    setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: ['secondaryData'] });
    }, 6000);
  }
});
```

---

## 11. Request Flow Example

```
User navigates to /@username/post-slug

1. Middleware
   └── Check redirects, CSP headers

2. Layout (server)
   ├── generateMetadata() → getPostCached()
   ├── prefetchQuery() for post, comments, votes
   └── dehydrate() → <Hydrate>

3. Page (server)
   ├── Validate params (username, permlink)
   ├── Same prefetch (deduplicated by cache())
   └── Return PostContent component

4. Browser
   ├── Receive HTML with dehydrated cache
   ├── React hydrates with cached data
   └── Client components become interactive

5. User interaction
   ├── Mutation (vote, comment) via transactionService
   └── Optimistic update → staggered invalidation
```

---

## 12. Feature Modules (`apps/blog/features/`)

| Feature | Purpose |
|---------|---------|
| `post-rendering/` | Display posts and comments |
| `post-editor/` | Create/edit posts |
| `list-of-posts/` | Post feeds and listing |
| `votes/` | Voting functionality |
| `mute-follow/` | Follow/unfollow/mute actions |
| `account-profile/` | User profile views |
| `account-settings/` | User settings |
| `account-social/` | Follow lists, badges |
| `account-lists/` | Followers/following lists |
| `activity-log/` | Notifications |
| `community-profile/` | Community pages |
| `communities-list/` | Communities browser |
| `search/` | Search functionality |
| `layouts/` | Layout components, providers |

---

## 13. Key Files Reference

| File | Purpose |
|------|---------|
| `app/layout.tsx` | Root layout, Providers wrapper, metadata |
| `proxy.ts` | Root redirect (/ → /trending), CSP |
| `lib/react-query.ts` | QueryClient factory for SSR/CSR |
| `lib/cached-api.ts` | Request-level API deduplication |
| `lib/feed-cache.ts` | Server-side cache of anonymous feed data |
| `lib/auth-utils.ts` | Server-side auth helpers |
| `store/app.ts` | Minimal Zustand store |
| `features/layouts/providers.tsx` | Client provider hierarchy |
| `features/layouts/site-header/main-bar.tsx` | Header/navigation |
| `components/dialog-login.tsx` | Login modal |

---

## 14. Environment Configuration

Key environment variables (see `.env.blog.example`):

```bash
# API Endpoints
HIVE_BLOG_API_ENDPOINT=https://api.hive.blog

# Feature Flags
NEXT_PUBLIC_STRICT_MODE=false

# Authentication
NEXT_PUBLIC_BACKEND_AUTHENTICATION=false
```

---

## 15. Performance Optimizations

- **Prefetching**: Dual triggers (1500px scroll + button)
- **Deduplication**: React `cache()` wrapper on API calls
- **Memoization**: `useMemo`, `useCallback` where needed
- **Lazy loading**: Dynamic imports
- **PWA**: next-pwa support

---

## Summary

Denser blog is a well-organized Next.js 16 application with:

- Feature-driven architecture (16 feature modules)
- SSR with React Query hydration pattern
- Minimal Zustand store (only session state)
- Direct Hive blockchain integration
- Strong TypeScript typing throughout
- Centralized transaction service for all blockchain ops
- Playwright for UI interactions and testing
