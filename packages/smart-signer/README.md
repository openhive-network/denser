SDK for authenticating Hive users and making operations on Hive
blockchain.

## Using in your application

1. Copy file `../../node_modules/@hiveio/hb-auth/dist/worker.js` to
   `public/auth/` before your application builds or starts in dev mode,
   see the `copy:public` script in
   [../../apps/blog/package.json](../../apps/blog/package.json).
2. Implement `@tanstack/react-query` provider in your application, see
   [../../apps/auth/components/common/providers.tsx](../../apps/auth/components/common/providers.tsx).
3. Add the API endpoint the login form gets its login challenge from:
   copy [../../apps/blog/pages/api/auth/challenge.ts](../../apps/blog/pages/api/auth/challenge.ts)
   to the same path in your application.
4. When you need authentication and session on back-end side, add API
   endpoints for login, logout and user info — just copy files
   [../../apps/auth/pages/api/auth/login.ts](../../apps/auth/pages/api/auth/login.ts),
   [../../apps/auth/pages/api/auth/logout.ts](../../apps/auth/pages/api/auth/logout.ts),
   and
   [../../apps/auth/pages/api/users/me.ts](../../apps/auth/pages/api/users/me.ts)
   to the same paths in your application. Then set
   `authenticateOnBackend` option to `true` in your login logic.
5. Create your own login page or login dialog based on
   [SignInForm](../../packages/smart-signer/components/auth/form.tsx),
   for instance.
6. Use react hook function
   [../../packages/smart-signer/lib/auth/use-logout.ts](../../packages/smart-signer/lib/auth/use-logout.ts)
   to logout user, see
   [../../apps/auth/components/site-header.tsx](../../apps/auth/components/site-header.tsx).
7. Translations: the package's strings are in
   [locales/\<lng\>/smart-signer.json](./locales). The app loads the
   `smart-signer` namespace with `loadSmartSignerTranslations` from
   [lib/i18n.ts](./lib/i18n.ts) in the namespace loader it passes to
   `createI18nClient` and `createI18nServer`
   ([../../packages/ui/lib/i18n-client.ts](../../packages/ui/lib/i18n-client.ts),
   [../../packages/ui/lib/i18n-server.ts](../../packages/ui/lib/i18n-server.ts));
   see the blog's [i18n/client.ts](../../apps/blog/i18n/client.ts) and
   [i18n/server.ts](../../apps/blog/i18n/server.ts). The files are
   bundled by these `import()` calls; the app reads no
   copy of them from `public/`.
   The language is the `NEXT_LOCALE` cookie. Keep every locale in sync with
   `en`: `node scripts/check-smart-signer-translations.js` checks it. The
   rules for user-facing text are under Translation Rules in
   [CLAUDE.md](../../CLAUDE.md).

8. Create environment variables for logger in your
   `.env.local` file, when you need to see logger messages emitted on
   lower levels during development, for instance:
   ```bash
   REACT_APP_LOGGING_BROWSER_ENABLED="true"
   REACT_APP_LOGGING_LOG_LEVEL="TRACE"
   ```
9. Copy has-client.d.ts to app [../../apps/auth/has-client.d.ts].
10. Put component
    [../../packages/smart-signer/components/modal-container.tsx](../../packages/smart-signer/components/modal-container.tsx)
    in your layout. This component should always exist in DOM. See
    [../../apps/auth/components/common/layout.tsx](../../apps/auth/components/common/layout.tsx).
    If you're already using npm package
    [react-modal-promise](https://github.com/cudr/react-modal-promise#readme)
    just ensure you have ModalContainer in your DOM.


## OAUTH server module and Rocket Chat integration

There is an OAUTH server module in smart-signer, implemented using
[node-oidc-provider](https://github.com/panva/node-oidc-provider)
library. You can use it in your application. Inspect [Blog
application](../../apps/blog) to learn how it could be done. Generally:

1. You need authentication and session on server side, so add API
   endpoints for login, logout and user info — just copy files
   [../../apps/blog/pages/api/auth/login.ts](../../apps/blog/pages/api/auth/login.ts),
   [../../apps/blog/pages/api/auth/logout.ts](../../apps/blog/pages/api/auth/logout.ts),
   and
   [../../apps/blog/pages/api/users/me.ts](../../apps/blog/pages/api/users/me.ts)
   to the same paths in your application. Set `authenticateOnBackend`
   option to `true` in your login logic.
2. Create API endpoint for OAUTH server module – just copy directory
   [../../apps/blog/pages/api/oidc](../../apps/blog/pages/api/oidc) to
   the same path in your application.
3. Create pages for Oauth interactions – see
   [../../apps/blog/pages/interaction](../../apps/blog/pages/interaction).
   Copying mentioned directory to the same path in your application
   should be enough.
4. Add rewrites for OAUTH server, see
   [../../apps/blog/next.config.js](../../apps/blog/next.config.js).
4. Set environment variables for Oauth flow, see [OIDC
   configuration](../../packages/smart-signer/lib/oidc.ts),
   [siteConfig](../../packages/ui/config/site.ts), and [env file for
   development](../../apps/blog/.env). Move files created in two
   preceding points, when you decide to use url paths other then
   default.
5. Use back-end side logic
   [loginPageController](../../packages/smart-signer/lib/login-page-controller.ts),
   [consentPageController](../../packages/smart-signer/lib/consent-page-controller.ts),
   in your oauth login logic.

The session on OAUTH server is synced with session in your app. Any
incoming OAUTH request for login implicates logging in user in your
application as well. When user is already logged in in your application,
any incoming OAUTH login request will be handled using existing back-end
session in your application, possibly invisibly on client side.

Both Oauth server and Rocket Chat integration need
`REACT_APP_LOGIN_AUTHENTICATE_ON_BACKEND` variable set to `"yes"`.

By default Outh server doesn't allow non-strict login (when user
authenticates with third party key: the login is signed with a key of an
account the user's authority is granted to, not with one of the user's
own keys). You can allow non-strict login by
setting property `urn:custom:client:allow-non-strict-login` to `true` in
Oauth client options.

Rocket Chat integration also doesn't allow non-strict login, by default.
To allow this you need to turn on non-strict login for Oauth client
`openhive_chat` (see above), and set value of environment variable
`REACT_APP_OPENHIVE_CHAT_ALLOW_NON_STRICT_LOGIN` to `"yes"`.

The chat window, the Matrix chat, the iframe integration and the OAuth
server behind `/api/oauth` sign a user in to the chat only while their
account still has the key they signed in with, which the server reads from an
API node each time ([chat-access.ts](./lib/auth/chat-access.ts)). After
changing that key they sign in to your application again first. A non-strict
login with the key of an account the user's authority is granted to is not
checked again, and neither is the Rocket.Chat token the iframe integration keeps
in the session since the sign-in. The OIDC server with its clients above checks
only whether the login was strict.


## Safe storage idle lock

A safe-storage session locks after a set time without activity; the next
signing asks for the password again.

- `REACT_APP_APP_SESSION_TIME` (seconds, default 900) is the deployment's
  idle time, and `REACT_APP_APP_SESSION_TIME_MAX` (seconds, default 8 hours,
  or the deployment's value when longer) the longest one a user may choose.
  Blog and wallet on one origin share safe storage: give both apps the same
  values.
- When signing in with safe storage the user picks the idle time from 5 min,
  15 min, 1 h, 8 h and the deployment's value, up to the maximum. The choice
  is kept per browser (localStorage `safe-storage-session-time`) for every app
  of the origin. A choice the maximum no longer allows falls back to the
  deployment's value.
- Activity is what hb-auth's beekeeper counts: unlocking, and every use of the
  unlocked keys (each signature, memo encryption and decryption, key checks).
  Reading the account list does not count. The session locks within about
  two seconds of the idle time running out.
- hb-auth's worker keeps the timeout of the client that started it, so the
  worker URL names the idle time (`?idle=<seconds>`). A new choice starts a
  new worker in each app at its next signing, which asks for the password
  once; the replaced worker is locked.
- The unlock dialogs and the account menu show the idle time, not a countdown.
  hb-auth does not tell pages when its worker locks, so a page that started
  the worker (it has signed with safe storage) asks it every 5 s which
  accounts it holds unlocked, which is no activity
  (`@hive/common-hiveio-packages/safe-storage-lock`). Once the signed-in
  account's keys lock, a notice says so and the account menu shows them
  locked instead of the idle time. A page that has not signed starts no
  worker to ask, and shows the idle time.
