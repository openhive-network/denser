'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { useStorageWithTTL } from '@ui/hooks/useStorageWithTTL';
import { StorageTTL } from '@ui/lib/storage-with-ttl';
import { useShownPath } from '@/blog/components/hooks/use-shown-path';
import { isLeavingOnSignOut } from '@/blog/features/tags-pages/sign-out-leave';
import { DEFAULT_HOME_PAGE, homePagePath, resolveHomePage } from '@/blog/lib/home-page';
import { syncHomePageCookie } from '@/blog/lib/home-page-cookie';
import { DEFAULT_PREFERENCES, isForYouEnabled, Preferences } from '@/blog/lib/utils';

/**
 * Keeps the cookie the server picks the feed of `/` by in step with the signed-in account and its
 * Home page preference: on load, and on a change of either, in this tab or another. A `/` already
 * open that shows another feed (after a sign-in or an account switch there) is rendered again; a
 * sign-out takes the reader from it by itself (sign-out-leave.ts).
 */
export function HomePageSync() {
  const router = useRouter();
  const isHome = usePathname() === '/';
  const shownPath = useShownPath();
  const { user, isHydrated } = useUserClient();
  const username = user.isLoggedIn ? user.username : '';
  const [preferences] = useStorageWithTTL<Preferences>(
    username ? `user-preferences-${username}` : '',
    DEFAULT_PREFERENCES,
    StorageTTL.PERMANENT
  );
  const homePage = username ? resolveHomePage(preferences.home_page, isForYouEnabled) : DEFAULT_HOME_PAGE;

  useEffect(() => {
    if (!isHydrated) return;
    syncHomePageCookie(username, homePage);
    if (isHome && shownPath !== homePagePath(username, homePage) && !isLeavingOnSignOut()) router.refresh();
  }, [isHydrated, username, homePage, isHome, shownPath, router]);

  return null;
}
