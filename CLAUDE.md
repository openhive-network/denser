# Denser Project Notes

## GitLab Instance
This project uses **gitlab.syncad.com**, NOT gitlab.com.
- Repository: https://gitlab.syncad.com/hive/denser
- Use `glab api "projects/hive%2Fdenser/..."` for API calls

## Git Workflow
- **Branching**: Feature branches from `develop`, MRs target `develop`
- **Main branch**: Periodically synced from `develop` (not direct commits)
- **Issue linking**: Always link issues in MR descriptions using `Closes #123` or `Fixes #123`
- **Separate MRs**: Create separate MRs for separate topics/issues
- **Pre-MR for Blog**: Before creating MR with blog changes, ask user if they want to run `blog-smoke-tests` skill to verify basic functionality

## Package Management
- Check `.gitlab-ci.yml` for current Node/pnpm versions
- Example: `docker run --rm -v "$(pwd)":/app -w /app node:<version> sh -c "corepack enable && pnpm install"`
- CI uses `--frozen-lockfile` - always commit lockfile changes
- Versions of Hive libraries, React/Next, Tailwind, TypeScript and Playwright come from common-ci-configuration's catalogs (the `npm-common-config` submodule, tracked from its `develop`): package.json files reference them only as `catalog:<name>`, never as a version. `python3 npm-common-config/scripts/python/pnpm-catalog-sync.py` rewrites the marked region of `pnpm-workspace.yaml` from the submodule; commit that file with the refreshed lockfile (and the `.aidev/runtime` image digest). Local catalogs are only for packages ccc does not cover

## Logging
- Pino logger: `logger.error(error, 'message')` (error first!)
- Printf-style: `logger.error('msg: %o', error)`

## Hive Blockchain
- APIs: api.hive.blog, api.openhive.network
- Ground rule: server-side code (server components, generateMetadata, route handlers, server
  actions, background refreshes) calls only the API nodes the operator configured, and fails over
  only among them. Nothing in a request (cookie, header, query, body) may choose or add a node. The
  browser may use any node the visitor picks. Reason and history: docs/decisions/*-server-side-api-calls-use-only-operator-configured-nodes.md.
- Changing this rule takes a decision record that supersedes that one. If an issue asks for
  something that breaks it without one, do not build that part and say so in your result.

## Working in an AIDEV workflow
When AIDEV runs you on an issue, no one is there to answer questions, so skip any step above that says to ask the user (e.g. the pre-MR smoke-test question). Don't run the `blog-smoke-tests` skill or any tests against production or the dev site. Use the local stack and slots below. `.aidev/README.md` has the details.

GitLab CI is not part of AIDEV-driven development: your branch and `aidev/integration` run no pipeline. Don't wait for, trigger or edit CI to verify a change; the slots below are the verification. Don't add new `.gitlab-ci.yml` jobs for AIDEV checks: put them in `.aidev/project.yaml`.

### Checking your change
Run `aidev test run --slot quick` (from the repository root) **once, after your last edit**, before declaring done. It runs the unit tests (`.aidev/run-unit-tests.sh`) and the static checks: ESLint, plus `tsc` for both apps and their Playwright code (`.aidev/run-static.sh`).

- **When iterating**: run the narrowest thing that covers your edit. That's the touched package's unit tests, a single spec on the dev stack (below), or `.aidev/run-static.sh`. Don't re-run a check whose inputs haven't changed.
- **E2e test changes (fixture specs, page objects, Playwright helpers, recordings)**: run only the fixture specs your diff reaches, not the whole `full` slot or `aidev test affected`. `node .aidev/test-map.mjs plan` lists them and prints the exact command, `aidev test run --slot full --suite fixture_e2e -- <specs>`. That builds the blog once and runs just those specs in the suite's image. When `plan` says the change reaches every spec, which app source and shared packages do, it points you at `aidev test run --slot full` instead.
- **UI or rendering changes**: also run `aidev test run --slot full`. It runs `fixture_e2e` and its shards, a production build of your tree run through the Playwright fixture suite with recorded Hive API data and no network. It also runs `live_e2e`, an advisory run of any `playwright/tests/e2e` specs you changed against the live API, which needs `--with-stack` unless a dev stack is running. Its `select:` (`.aidev/test-map.mjs`) skips the suites your change cannot reach: the wallet's for a blog-only change, the blog's for a wallet-only one, all of them for documentation. The gate applies the same selects and runs whole suites. `.aidev/README.md` has the rules and the recall replay. `full` does not repeat `unit` and `static`; they are `quick`'s.
- **Page weight and Lighthouse**: no gate measures them. `lighthouse_fixture` runs once a day on `aidev/integration` (`.aidev/soak.yaml`). For a change that may add script, images or requests to a page, run `aidev test run --slot system --suite lighthouse_fixture`.

### The live dev stack
When the prompt has a **Live dev stack** section, a blog built from *your worktree* is already running: `next dev` with hot reload, against the fixture replay proxy. Its address is in `$DENSER_DEV_BLOG_URL`. Use it instead of starting your own server:

- **Look at a page**: `curl -s "$DENSER_DEV_BLOG_URL/trending"`. Edits under `apps/` and `packages/` recompile on the next request.
- **Run a fixture spec against it**, in seconds:
  `.aidev/dev-stack-spec.sh playwright/tests/fixture/postDetail.spec.ts -g ANON-POST-07 --retries=0`
  The path is relative to `apps/blog`. Check interactive (in-browser) behaviour with fixture data this way.
- **Open it in a browser**: browser checks against `$DENSER_DEV_BLOG_URL` work; the page hydrates and makes its client API calls (`allowedDevOrigins` admits `127.0.0.1`). With fixture data those calls go to `http://localhost:8200`, the proxy only inside the stack's network, so in-page data from a host browser needs a stack in live mode (`DENSER_DEV_API_ENDPOINT`, see `.aidev/README.md`).
- **Switch which recording the stack serves**: `curl -s -X PUT -H "x-aidev-fixture-token: $(.aidev/dev-stack-token.sh)" "$DENSER_DEV_FIXTURE_URL/__aidev/fixture-set/<name>"`, where `<name>` is a directory of `apps/blog/playwright/tests/mock/fixtures/`.
- Readiness: `aidev project devstack status --name "$AIDEV_DEV_STACK_NAME"`.

The dev stack is for fast feedback; `next dev` is not the production build. The verdict comes from the `full` slot. If there's no Live dev stack section, work without it.

---

## Tech Stack & Frameworks

### Core
- **Monorepo**: Turborepo with pnpm workspaces
- **Node**: >=24 (exact version from common-ci-configuration's `NODE_VERSION`; no repo-owned pin)
- **pnpm**: >=9.5.0 (packageManager: pnpm@10.33.0, common-ci-configuration's version)
- **TypeScript**: 5.x (ccc's `typescript-toolset` catalog; typescript-eslint 8 needs <6)

### Frontend Framework
- **Next.js**: 16.x (App Router, Turbopack; ccc's `react-toolset` catalog)
- **React**: 19.x (ccc's `react-toolset` catalog)

### Styling
- **Tailwind CSS**: 4 (ccc's `tailwind-toolset` catalog), configured CSS-first in `@hive/tailwindcss-config`'s `globals.css` (`@theme`, `@source`, `@plugin`); only the typography plugin's `prose` styles stay in `typography.config.js`
- **PostCSS**: `@tailwindcss/postcss`
- **class-variance-authority**: for variant styling
- **clsx** + **tailwind-merge**: class composition

### UI Components
- **Radix UI**: headless primitives (dialog, dropdown, popover, tabs, tooltip, etc.)
- **Lucide React**: icons
- **shadcn/ui pattern**: Radix + Tailwind in `@hive/ui` package

### State Management
- **Zustand**: client state
- **TanStack React Query**: 5.x for server state / data fetching

### Forms & Validation
- **React Hook Form**: 7.x
- **Zod**: schema validation
- **@hookform/resolvers**: Zod integration

### Internationalization
- **i18next** + **react-i18next**: translations in `locales/` directory

### Blockchain
- **@hiveio/wax**: Hive blockchain operations
- **@hiveio/hb-auth**: authentication worker
- **hive-auth-client**: HiveAuth integration

### Testing
- **Playwright**: E2E tests with multiple configs (local, mirrornet)
- **Blog Smoke Tests**: Before creating MR for blog changes, consider running smoke tests via `blog-smoke-tests` skill (15 tests covering homepage, navigation, profiles, tooltips, etc.)

### Internal Packages (`packages/`)
| Package | Purpose |
|---------|---------|
| `@hive/ui` | Shared UI components (Radix + Tailwind) |
| `@hive/transaction` | Blockchain transaction handling |
| `@hive/smart-signer` | Multi-method signing (Keychain, HiveAuth, etc.) |
| `@hive/renderer` | Content rendering |
| `@hive/middleware` | Shared Next.js middleware |
| `@hive/tailwindcss-config` | Shared Tailwind config |
| `@hive/tsconfig` | Shared TypeScript config |
| `@hive/eslint-config-custom` | Shared ESLint rules |
| `@hive/prettier-config-custom` | Shared Prettier config |

---

## Blog App File Structure (`apps/blog/`)

```
apps/blog/
├── app/                          # Next.js App Router
│   ├── layout.tsx                # Root layout
│   ├── page.tsx                  # Homepage
│   ├── error.tsx                 # Error boundary
│   ├── api/                      # API routes
│   ├── (main-and-community)/     # Route group for main feeds
│   │   ├── layout.tsx
│   │   ├── trending/
│   │   ├── hot/
│   │   ├── created/
│   │   ├── payout/
│   │   ├── muted/
│   │   └── roles/
│   ├── [param]/                  # Dynamic routes (users, communities)
│   ├── communities/              # Communities listing
│   ├── search/                   # Search page
│   ├── welcome/                  # Welcome/onboarding
│   ├── healthchecker/            # Health check endpoint
│   ├── faq.html/                 # Static FAQ page
│   ├── privacy.html/             # Privacy policy
│   ├── tos.html/                 # Terms of service
│   └── submit.html/              # Submit post form
│
├── features/                     # Feature modules (domain-driven)
│   ├── post-rendering/           # Post display components
│   │   ├── comment-list.tsx
│   │   ├── comment-list-item.tsx
│   │   ├── share-post-*.tsx
│   │   ├── user-info.tsx
│   │   ├── hooks/
│   │   └── lib/
│   ├── post-editor/              # Post creation/editing
│   ├── list-of-posts/            # Post lists/feeds
│   ├── layouts/                  # Layout components
│   ├── account-profile/          # User profile views
│   ├── account-settings/         # User settings
│   ├── account-social/           # Follow/mute functionality
│   ├── account-lists/            # Followers/following lists
│   ├── activity-log/             # User activity
│   ├── community-profile/        # Community pages
│   ├── communities-list/         # Communities browser
│   ├── search/                   # Search feature
│   ├── votes/                    # Voting UI
│   ├── mute-follow/              # Mute/follow actions
│   ├── suggestions-posts/        # Suggested posts
│   ├── tags-pages/               # Tag browsing
│   └── static-pages/             # Static content
│
├── components/                   # Shared app-level components
│   ├── hooks/                    # Custom React hooks
│   ├── base-path-link.tsx
│   ├── dialog-login.tsx
│   ├── healthcheckers-wrapper.tsx
│   └── ...
│
├── lib/                          # Utilities & helpers
│   ├── utils.ts                  # General utilities
│   ├── react-query.ts            # Query client config
│   ├── cached-api.ts             # API caching helpers
│   ├── auth-utils.ts             # Auth utilities
│   ├── get-metadata.ts           # SEO metadata
│   └── markdowns/                # Markdown utilities
│
├── i18n/                         # i18n configuration
├── locales/                      # Translation files (en, es, fr, etc.)
├── public/                       # Static assets
├── pages/                        # Legacy pages (if any)
├── playwright/                   # E2E test support files
├── proxy.ts                      # Next.js proxy (formerly middleware)
├── next.config.js                # Next.js configuration
└── tailwind.config.js            # Tailwind (imports shared config)
```

### Conventions

1. **Route Groups**: Use `(group-name)` for logical grouping without URL impact
2. **Features**: Domain-driven modules in `features/` with co-located components, hooks, and lib
3. **Components**: Each feature has its own components; shared ones go in `components/`
4. **Hooks**: Co-locate with feature or place in `components/hooks/` if shared
5. **API Routes**: Place in `app/api/` following Next.js App Router conventions
6. **Static Pages**: Use `.html` suffix directories for static HTML pages

---

## Clean Code Guidelines

### File Size & Structure
- **Max ~200-300 lines per file** - large files are hard to debug and maintain
- **One component per file** - easier to locate and test
- **Split large components** - extract sub-components, hooks, and utilities
- **Co-locate related code** - keep hooks/utils near their consumers

### Functions & Components
- **Single Responsibility** - each function/component does one thing well
- **Max ~50 lines per function** - if longer, split into smaller functions
- **Descriptive names** - `getUserProfile()` not `getData()`, `PostCard` not `Card1`
- **Extract custom hooks** - reusable logic goes into `useXxx()` hooks
- **Avoid prop drilling** - use context or composition for deep props

### Code Quality
- **DRY (Don't Repeat Yourself)** - extract shared logic into utilities/hooks
- **Early returns** - reduce nesting with guard clauses
- **Avoid magic numbers/strings** - use named constants
- **Type everything** - leverage TypeScript, avoid `any`
- **Handle errors** - always handle error states in async operations

### Naming Conventions
- **Components**: PascalCase (`UserProfile.tsx`)
- **Hooks**: camelCase with `use` prefix (`useUserData.ts`)
- **Utilities**: camelCase (`formatDate.ts`)
- **Constants**: SCREAMING_SNAKE_CASE (`MAX_RETRY_COUNT`)
- **Types/Interfaces**: PascalCase (`UserProfile`, `IApiResponse`)

### React Specific
- **Prefer functional components** with hooks
- **Memoize expensive computations** - `useMemo`, `useCallback` where needed
- **Avoid inline functions in JSX** - extract handlers
- **Use fragments** `<>...</>` instead of unnecessary wrapper divs
- **Key prop** - always use stable, unique keys in lists

### What to Avoid
- God components (500+ lines doing everything)
- Deeply nested ternaries
- Business logic in components (extract to hooks/utils)
- Commented-out code (delete it, git has history)
- Console.logs in production code (use logger)
- Ignoring TypeScript errors with `@ts-ignore`

---

## ESLint Rules for Code Quality

The project enforces code quality and consistency via ESLint. Run `pnpm lint` after changes to check. All rules are set to **warn** to allow gradual adoption.

### TypeScript Strict Typing

| Rule | Purpose |
|------|---------|
| `@typescript-eslint/no-explicit-any` | Disallows `any` type - use `unknown` with type guards |
| `@typescript-eslint/consistent-type-assertions` | Discourages `as Type` - prefer proper typing |
| `@typescript-eslint/no-non-null-assertion` | Discourages `!` operator - prefer proper null checks |
| `@typescript-eslint/no-unused-vars` | Detects unused variables (prefix with `_` to ignore) |
| `@typescript-eslint/ban-ts-comment` | Requires description for `@ts-ignore` (min 10 chars) |

### Naming Conventions

| Rule | Convention |
|------|------------|
| Variables | `camelCase`, `UPPER_CASE` (constants), `PascalCase` (React components) |
| Functions | `camelCase`, `PascalCase` (React components) |
| Parameters | `camelCase` (prefix `_` for intentionally unused) |
| Types/Interfaces | `PascalCase` |
| Enum members | `PascalCase` or `UPPER_CASE` |

**Example violations:**
```typescript
// Bad - snake_case variable
const user_profile = fetchProfile();

// Good - camelCase
const userProfile = fetchProfile();

// Bad - unused parameter
function handleClick(event) { doSomething(); }

// Good - prefix with underscore
function handleClick(_event) { doSomething(); }
```

### Code Quality

| Rule | Purpose |
|------|---------|
| `eqeqeq` | Enforce `===` instead of `==` (type-safe comparisons) |
| `prefer-const` | Prefer `const` over `let` when never reassigned |
| `no-console` | Discourage `console.log` - use logger instead |

### How to Fix Common Issues

**Instead of `any`:**
```typescript
// Bad
function handleError(error: any) { ... }

// Good - use unknown with type guard
function handleError(error: unknown) {
  if (error instanceof Error) {
    logger.error(error, 'Operation failed');
  }
}

// Good - use specific type
function handleError(error: Error) { ... }
```

**Instead of `as Type`:**
```typescript
// Bad
const config = JSON.parse(data) as AppConfig;

// Good - use type guard
function isAppConfig(obj: unknown): obj is AppConfig {
  return typeof obj === 'object' && obj !== null && 'apiUrl' in obj;
}
const parsed = JSON.parse(data);
if (isAppConfig(parsed)) {
  const config = parsed; // typed as AppConfig
}

// Good - use zod schema validation
const configSchema = z.object({ apiUrl: z.string() });
const config = configSchema.parse(JSON.parse(data));
```

**Instead of `@ts-ignore`:**
```typescript
// Bad - no explanation
// @ts-ignore
someCode();

// Good - with explanation
// @ts-ignore - Third-party library types are incorrect for this overload
someCode();

// Better - use @ts-expect-error (fails if error disappears)
// @ts-expect-error - Third-party library types are incorrect
someCode();
```

**Instead of non-null assertion:**
```typescript
// Bad
const name = user!.name;

// Good - explicit check
if (user) {
  const name = user.name;
}

// Good - optional chaining with fallback
const name = user?.name ?? 'Anonymous';
```

### Running Lint
```bash
# Lint specific package
pnpm --filter @hive/blog lint

# Lint all packages
pnpm lint

# Auto-fix fixable issues
pnpm --filter @hive/blog lint -- --fix
```

### Translation Rules

**IMPORTANT: Never use inline strings for user-facing text!**

AIDEV now injects translation rules into its prompts and runs a machine translation review for changes touching locale files, configured by the `i18n:` section of `.aidev/project.yaml`.

All user-visible text must use translation keys via the `t()` function. This ensures:
- Proper internationalization (i18n) support
- Consistent text management
- Easy translation to other languages

**Bad - inline strings:**
```tsx
// DON'T do this
<Button>Submit</Button>
<p>Loading...</p>
<span>No results found</span>
{error && <div>Something went wrong</div>}
```

**Good - translation keys:**
```tsx
// DO this
<Button>{t('common.submit')}</Button>
<p>{t('global.loading')}</p>
<span>{t('search_page.no_results')}</span>
{error && <div>{t('global.something_went_wrong')}</div>}
```

**Usage pattern:**
```tsx
import { useTranslation } from '@/blog/i18n/client';

function MyComponent() {
  const { t } = useTranslation('common_blog');

  return <div>{t('namespace.key_name')}</div>;
}
```

**Server code** (server components, `generateMetadata` page titles) can't use the hook; use the app's `i18n/server`:
```tsx
import { getTranslation } from '@/blog/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslation('common_blog');
  return { title: t('page_titles.trending_posts') };
}
```

**Shared packages** (`@hive/ui`) don't own locale files: take the app's `t` as a prop (see `ModeSwitchInput`) or the translated text (see `Toaster`'s `label`).

ESLint (`@hive/i18n/no-untranslated-text` of `packages/eslint-plugin-i18n`, an error in `@hive/eslint-config-custom`) rejects hard-coded user-facing text in the apps, `packages/ui` and `packages/smart-signer`:
- JSX text children, and strings, `?:`/`||` branches (nested to any depth) and templates with words rendered as JSX children;
- string literals or worded templates in `aria-label`, `placeholder`, `title`, `alt` and the attributes and props that name text (`label`, `content`, `description`, `tooltip`, `*Label`, `*Text`, `*Title`, ...), and prose (a capitalised word followed by another) or non-Latin script in any other attribute but `className`, `style`, `href`, `src`, `id`, `key` and `data-*`;
- the `title`, `description` and `label` of any object (toasts and their builders, select options, page metadata), and `message` in a `toast()`/`handleError()` argument;
- string defaults of `label`, `text`, `title` and `*Label`/`*Text`/`*Title` parameters (take the translated text as a prop, or use `DefaultCloseLabel`).

Text is a letter of any script (a CJK or Cyrillic literal is text). It lets through text without letters (punctuation, numbers, emoji), bare URLs, hex colours, dotted translation keys handed on to a later `t()`, and the untranslated names of `.aidev/i18n/glossary.en.md` (`UNTRANSLATED_NAMES` in the config: Hive, HBD, HP, RC, NSFW, ...). Unit tests may build objects with titles; Playwright code is not checked. Text that truly is not for translation (a dev-only overlay, an English legal page, Hive entry data) takes an `// eslint-disable-next-line @hive/i18n/no-untranslated-text -- <why>` comment. Disable only the rule the line needs: the formatting and sentence rules below have their own names and stay on.

**Formatting:** numbers, amounts, dates, relative times, durations and lists shown to the user come from `@ui/lib/locale-format` with the active locale (`useLocale().locale`, `i18n.language`, or the `locale` of the server's `getTranslation`): `formatNumber`, `formatAmount` (`"1,234.500 HBD"`), `formatAbbreviatedAmount`, `formatDollars`, `formatPercent`, `formatDateTime` (named formats, `'UTC'` for chain dates rendered on the server), `getTimeAgoString`, `formatDuration`, `formatList` and `joinSentences`; a NaiAsset is `formatAsset(asset, { locale })` (`@ui/lib/asset-format`). `@hive/i18n/no-adhoc-format` rejects, outside that module:
- `toFixed()` digits, and a dayjs or moment `.format()`, that are rendered, put in a DOM attribute or a text prop (`title={x.toFixed(3)}`), a template, a `+` concatenation, the values of `t()` or `<Trans values>`, or returned by a display helper (`format*`, `display*`, `*Label`, `*Text`, `*Summary`, `*Title`), also through `String()` or `.replace()` and other string methods (an input's `value`, a component's value prop, a `format*Input`/`*Value` helper or the chain may still use it);
- `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString` and `Intl.*Format`, with or without `new`.

`@hive/i18n/no-joined-translation` rejects a `t()` joined to other text with `+`, in a template holding more than it (a page title's `- Hive` affix is fine), in an array `.join()`, or rendered in JSX beside another expression that gives text (`{t('a.claim')}{formatList(items)}`; markup beside it is fine): put the sentence in one key with `{{placeholders}}`, use `<Trans>`, `formatList()` or, for whole sentences, `joinSentences()`.

`lint:translations:usage` also fails a key with plural forms (`_one`/`_few`/`_many`/`_other`) called without a `count` option (a `count` property: `{ value: item.count }` is not one).

**Glossaries:** before writing or changing a string in any locale (blog, wallet or smart-signer), read `.aidev/i18n/glossary.<lang>.md` and follow it: its terms, register (formal or informal address), plural forms, number/date conventions and untranslated names. An `agreed` term was settled by the tester; keep it unless a new tester decision changes it. A term the glossary lacks: use the locale's most frequent rendering and add it as `unreviewed` in the same change. Don't copy a string listed under "Known drift". `.aidev/i18n/README.md` explains the format.

### Translation Keys Validation

#### 1. Cross-locale key sync
Validates that all locales have the same keys as English reference.

```bash
pnpm --filter @hive/blog lint:translations
```

**What it checks** (same validator as the Wallet's `lint:translations`, `scripts/translation-validator.js`):
- Missing keys (present in English but missing in other locales; i18next plural keys per the locale's own plural categories)
- Extra keys (present in other locales but not in English reference)
- Interpolation placeholders (`{{name}}`) and `<Trans>` tags that differ from English
- Values identical to English (untranslated), in every locale, a one-word label as much as a sentence. Brand names and other legitimate copies go in the allow-list in `scripts/check-blog-translations.js`
- Missing translation files

Both blog checks run in the `static` verification suite (`.aidev/run-static.sh`), with the same sync check for the smart-signer package's locales (`node scripts/check-smart-signer-translations.js`) and the usage checks of the wallet and both packages below.

#### 2. Translation usage validation
Validates that all `t('key')` and `<Trans i18nKey="key">` calls in code reference existing translation keys.

```bash
# Check for missing keys
pnpm --filter @hive/blog lint:translations:usage

# Also show potentially unused keys (-- passes flag to the script)
pnpm --filter @hive/blog lint:translations:usage -- --unused
```

The same check covers the wallet (`pnpm --filter @hive/wallet lint:translations:usage`), `packages/smart-signer` (`node scripts/check-smart-signer-translation-usage.js`: its own `smart-signer.json` or the apps' namespace) and `packages/ui` (`node scripts/check-ui-translation-usage.js`: the package owns no locales). A shared package's key must resolve in every app that renders it: the blog's and the wallet's English file both (for smart-signer, its own `smart-signer.json` does for both). A component only one app renders names that app's namespace in the call, `t('search_mode.sort_by', { ns: 'common_blog' })`, and is checked against that app alone.

**What it checks:**
- All `t('key')` function calls reference existing keys
- All `<Trans i18nKey="key">` components reference existing keys
- Reports file and line number for invalid keys
- Optionally reports unused translation keys

**Reference locale:** English (`en`) is the source of truth.

**Fixing issues:**
1. Missing keys in code: Add the key to `apps/blog/locales/en/common_blog.json`
2. Missing keys in locales: Copy from English and translate
3. Extra keys: Remove outdated keys or add to English if valid

**Scripts location:** `scripts/check-blog-translations.js` (policy) + `scripts/translation-validator.js` (shared with Wallet), `scripts/check-*-translation-usage.js` (one per code base) + `scripts/translation-usage.js` (shared)

**Translations location:** `apps/blog/locales/[lang]/common_blog.json`

---

## LocalStorage with TTL (Time To Live)

**IMPORTANT: Never use raw `localStorage` for temporary data!**

The application stores data in localStorage for various purposes. To prevent localStorage from growing indefinitely and storing stale data, all temporary data must use TTL utilities.

### ESLint Rule

The `no-restricted-globals` rule warns against direct `localStorage` usage. Use the provided utilities instead:

```typescript
// ❌ Bad - raw localStorage
localStorage.setItem('draft', text);
const draft = localStorage.getItem('draft');

// ✅ Good - with TTL utilities
import { setStorageItem, getStorageItem, StorageTTL } from '@ui/lib/storage-with-ttl';
setStorageItem('draft', text, StorageTTL.DRAFT);
const draft = getStorageItem<string>('draft');

// ✅ Good - React hook with TTL
import { useStorageWithTTL, StorageTTL } from '@hive/ui';
const [draft, setDraft, removeDraft] = useStorageWithTTL('draft', '', StorageTTL.DRAFT);
```

### TTL Constants

| Constant | Duration | Use Case |
|----------|----------|----------|
| `StorageTTL.DRAFT` | 30 days | Draft posts, comments |
| `StorageTTL.UI_STATE` | 30 days | Reply box state, UI preferences |
| `StorageTTL.SESSION` | 7 days | Session-related data |
| `StorageTTL.CACHE` | 1 hour | Cached API responses |
| `StorageTTL.PERMANENT` | null | User settings, preferences |

### Data Categories

| Data Type | TTL Needed? | Notes |
|-----------|-------------|-------|
| Draft posts/comments (`replyTo-*`, `postData-*`) | ✅ `DRAFT` | Auto-expire after 30 days |
| Reply box state (`replybox-*`) | ✅ `UI_STATE` | Auto-expire after 30 days |
| User preferences (`user-preferences-*`) | ❌ `PERMANENT` | Never expires |
| Node endpoints (`node-endpoint`, etc.) | ❌ `PERMANENT` | User settings |
| Language (`NEXT_LOCALE`) | ❌ `PERMANENT` | User preference |
| Templates (`hivePostTemplates-*`) | ❌ `PERMANENT` | User content |
| Vote values (`votesValues`) | ❌ `PERMANENT` | User preference |

### Storage Cleanup

The `<StorageCleanup />` component automatically cleans expired items on app startup. Add it to the root layout:

```tsx
import { StorageCleanup } from '@hive/ui';

export default function RootLayout({ children }) {
  return (
    <html>
      <body>
        <StorageCleanup />
        {children}
      </body>
    </html>
  );
}
```

### Available Utilities

**Low-level functions** (`@ui/lib/storage-with-ttl`):
- `setStorageItem(key, value, ttl)` - Store with TTL
- `getStorageItem<T>(key)` - Retrieve (returns null if expired)
- `removeStorageItem(key)` - Remove item
- `cleanupExpiredItems()` - Remove all expired items
- `removeByPrefix(prefix)` - Remove all items with prefix (regardless of expiration)
- `refreshStorageTTL(key, ttl)` - Update TTL of existing item
- `getStorageStats()` - Debug info about storage usage

**React hooks** (`@ui/hooks/useStorageWithTTL`):
- `useStorageWithTTL(key, initialValue, ttl)` - General purpose hook with cross-tab sync

### When to Use What

1. **Temporary data (drafts, UI state)**: Always use `StorageTTL.DRAFT` or `StorageTTL.UI_STATE`
2. **User preferences/settings**: Use `StorageTTL.PERMANENT` (null)
3. **Cached API data**: Use `StorageTTL.CACHE` (1h)

### Legacy Data Migration

Existing localStorage data without TTL structure is handled gracefully:
- `getStorageItem()` returns legacy data as-is
- Legacy items will be gradually replaced when users interact with the app
- `cleanupExpiredItems()` only removes items with TTL structure that have expired
