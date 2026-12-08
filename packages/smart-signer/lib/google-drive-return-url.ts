/**
 * Source of `isValidReturnUrl(url)` for the Google Drive callback pages' inline script, shared by the
 * blog's and the wallet's callback so both run the same check. It takes the return URL only when it
 * resolves to this origin as the browser resolves it: a test on the first characters lets "/"
 * followed by a backslash through, which browsers read as "//host".
 */
export const RETURN_URL_CHECK_SCRIPT = `function isValidReturnUrl(url) {
        try {
          return typeof url === 'string' && new URL(url, window.location.origin).origin === window.location.origin;
        } catch (e) {
          return false;
        }
      }`;
