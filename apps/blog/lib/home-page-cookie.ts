import { clearObserverCookie, writeObserverCookie } from '@smart-signer/lib/auth/observer-cookie';
import { DEFAULT_HOME_PAGE, HOME_PAGE_COOKIE, homePageCookieValue, type HomePage } from './home-page';

const COOKIE_MAX_AGE_S = 365 * 24 * 60 * 60;

const hasHomePageCookie = () =>
  document.cookie.split(';').some((pair) => pair.trim().startsWith(`${HOME_PAGE_COOKIE}=`));

/**
 * Mirrors the feed `username` ('' when signed out) chose for `/` to the server. Only a choice other
 * than the default has a cookie. The server needs the observer cookie with it, which otherwise ends
 * with the browser session while the sign-in does not: it is kept as long as the choice is.
 */
export function syncHomePageCookie(username: string, homePage: HomePage): void {
  if (username && homePage !== DEFAULT_HOME_PAGE) {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${HOME_PAGE_COOKIE}=${homePageCookieValue(username, homePage)}; path=/; max-age=${COOKIE_MAX_AGE_S}; SameSite=Lax${secure}`;
    writeObserverCookie(username, COOKIE_MAX_AGE_S);
    return;
  }
  if (!hasHomePageCookie()) return;
  document.cookie = `${HOME_PAGE_COOKIE}=; path=/; max-age=0`;
  if (username) writeObserverCookie(username);
  else clearObserverCookie();
}
