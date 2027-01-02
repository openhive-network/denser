export const TRENDING_PATH = '/trending';
export const FOR_YOU_PATH = '/for-you';

/** What `/` can show a signed-in reader, in the order Settings offers them. */
export const HOME_PAGES = ['my-friends', 'trending', 'for-you'] as const;
export type HomePage = (typeof HOME_PAGES)[number];
export const DEFAULT_HOME_PAGE: HomePage = 'trending';

/**
 * Names the account and the feed it chose for `/` (`alice:my-friends`), so that the server can read
 * the choice, which is stored in the browser with the account's other preferences.
 */
export const HOME_PAGE_COOKIE = 'home_page';

const isHomePage = (value: unknown): value is HomePage => HOME_PAGES.some((homePage) => homePage === value);

/** The feed a stored choice stands for: Trending without one, for an unknown one and for a For You that is off. */
export function resolveHomePage(choice: unknown, isForYouEnabled: boolean): HomePage {
  if (!isHomePage(choice) || (choice === 'for-you' && !isForYouEnabled)) return DEFAULT_HOME_PAGE;
  return choice;
}

/** The path of the page that shows `homePage` to `username`. */
export function homePagePath(username: string, homePage: HomePage): string {
  switch (homePage) {
    case 'my-friends':
      return `/@${username}/feed`;
    case 'for-you':
      return FOR_YOU_PATH;
    case 'trending':
      return TRENDING_PATH;
  }
}

export const homePageCookieValue = (username: string, homePage: HomePage): string => `${username}:${homePage}`;

/**
 * The path of the page `/` serves a request: the choice in its `HOME_PAGE_COOKIE` when its observer
 * cookie names the same account, else Trending.
 */
export function homePagePathOfCookies(
  homePageCookie: string | undefined,
  observerCookie: string | undefined,
  isForYouEnabled: boolean
): string {
  if (!homePageCookie || !observerCookie || !/^[a-z0-9.-]{1,16}$/.test(observerCookie)) return TRENDING_PATH;
  const [username, choice, ...rest] = homePageCookie.split(':');
  if (username !== observerCookie || rest.length > 0) return TRENDING_PATH;
  return homePagePath(username, resolveHomePage(choice, isForYouEnabled));
}
