# Rocket.Chat in denser's chat window

With `REACT_APP_OPENHIVE_CHAT_WINDOW_ENABLE=yes` the blog shows Rocket.Chat in its chat drawer, signed in as the
current user. Neither denser's page nor its server ever holds the chat login:

1. The first opening asks the user whether they want to join. Until then nothing of the chat loads: signing in to
   Rocket.Chat creates the account of a user who has none.
2. The drawer's iframe starts at denser's `/api/chat/window`, which answers only a frame of denser's own pages. It
   sends the frame on to the session page on Rocket.Chat's origin with an access token of denser's OAuth server in the
   address's fragment, valid for one minute. It gives the token only while the account still has the key the user signed
   in with, which it reads from an API node each time (not for a login with the key of an account the user's authority
   is granted to, which only `REACT_APP_OPENHIVE_CHAT_ALLOW_NON_STRICT_LOGIN=yes` lets chat).
3. The session page (`denser-session.html`) signs in with that token at Rocket.Chat's REST API, stores the login where
   Rocket.Chat's client looks for it, and continues into Rocket.Chat. It keeps a login the user has there already.
4. When the user signs out of denser or switches to another account, the same page ends their chat login.

## What Rocket.Chat needs

- Its custom OAuth service `denser`, as for "log in with denser" on its own login page
  (`DENSER_SERVER_OAUTH_OPENHIVE_CHAT_SECRET` here is that service's secret).
- `denser-session.html`, served at `/denser-session.html` of its origin, and only for frames of denser. For nginx, with
  the hash of the page's script (the command below prints it):

  ```nginx
  location = /denser-session.html {
      root /var/www/denser;
      add_header Content-Security-Policy "default-src 'none'; script-src 'sha256-<hash>'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors https://<denser's host>" always;
      add_header Referrer-Policy no-referrer always;
      add_header X-Content-Type-Options nosniff always;
      add_header Cache-Control no-store always;
  }
  ```

  ```bash
  python3 -c 'import base64,hashlib,re,sys;s=re.search(r"<script>(.*?)</script>",sys.stdin.read(),re.S)[1];print(base64.b64encode(hashlib.sha256(s.encode()).digest()).decode())' < denser-session.html
  ```
- Its own pages framed by denser: `frame-ancestors` of their CSP has to name denser's origin.

The session page relies on where Rocket.Chat's client keeps its login (`Meteor.userId`, `Meteor.loginToken`,
`Meteor.loginTokenExpires` in local storage) and on `/api/v1/login`, `/api/v1/me` and `/api/v1/logout`. Tried with
Rocket.Chat 8.9; try it again before an upgrade.
