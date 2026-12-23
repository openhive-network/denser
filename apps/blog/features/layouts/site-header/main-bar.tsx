'use client';

import { Button, buttonVariants } from '@ui/components/button';
import { Icons } from '@ui/components/icons';
import { TooltipContent } from '@ui/components/tooltip';
import { siteConfig } from '@ui/config/site';
import { isLiteEnabled } from '@ui/config/lite';
import { Link } from '@hive/ui';
import React, { useState, FC, useEffect, useCallback, useLayoutEffect } from 'react';
import clsx from 'clsx';
import { cn } from '@ui/lib/utils';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { Avatar, AvatarFallback, AvatarImage, Skeleton } from '@ui/components';
import { useQuery } from '@tanstack/react-query';
import UserMenu from '@/blog/features/layouts/site-header/user-menu';
import { useUnreadNotifications } from '@/blog/features/activity-log/hooks/use-unread-notifications';
import { ManabarRing } from './manabar-ring';
import TooltipContainer from '@ui/components/tooltip-container';
import { ModeSwitchInput } from '@ui/components/mode-switch-input';
import { useUserAvatarUrl } from '@hive/ui';
import { getHiveSenseStatus } from '@transaction/lib/hivesense-api';
import { useLoggedUserManabars } from '@/blog/features/votes/hooks/use-logged-user';
import DialogLogin from '@/blog/components/dialog-login';
import GuestWritePostTrigger from '@/blog/features/lite-account/guest-write-post-trigger';
import LiteIdentityMenu from '@/blog/features/lite-account/lite-identity-menu';
import LiteDeviceExpiryBanner from '@/blog/features/lite-account/lite-device-expiry-banner';
import ModeToggle from '@/blog/features/layouts/mode-toggle';
import LangToggle from '@/blog/features/layouts/lang-toggle';
import { hoursAndMinutes } from '@/blog/lib/utils';
import Sidebar from '@/blog/features/layouts/sidebar';
import { useTranslation } from '@/blog/i18n/client';
import { usePathname } from 'next/navigation';
import { MainNav } from './main-nav';
import SearchButton from './search-button';
import { useIdleAfterLoad } from '@/blog/components/hooks/use-idle-after-load';
import LoginKeyBadge from './login-key-badge';
import { useLoginAuthorityLabels } from './use-login-authority-labels';
import { HEADER_FOCUS_RING } from './header-focus-ring';
import { useEndSignOutLeaveOnNavigation } from '@/blog/features/tags-pages/sign-out-leave';
import { HIDDEN_SITE_HEADER_VISIBLE_PX, SHOWN_SITE_HEADER_PX, SITE_HEADER_OFFSET_VAR } from './site-header-offset';

/** Clears the RC ring (48 px around the 36 px avatar) by 2 px, so the focus ring surrounds both */
const AVATAR_FOCUS_RING =
  'ring-offset-background focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-8';

const HEADER_HEIGHT = `${SHOWN_SITE_HEADER_PX}px`;
const HIDDEN_HEADER_VISIBLE_HEIGHT = `${HIDDEN_SITE_HEADER_VISIBLE_PX}px`;

const MainBar: FC = () => {
  const { t } = useTranslation('common_blog');
  const pathname = usePathname();
  const { user } = useUserClient();
  // On every page: reading safe storage's keys would load wax; the menu reads them when opened, and
  // until then the keys this device last read are named
  const loginAuthority = useLoginAuthorityLabels(user, { deferSafeStorage: true });
  const avatarUrl = useUserAvatarUrl(user?.username || '', 'small');
  const [isClient, setIsClient] = useState(false);
  // Here, as the header outlives every page a sign-out leaves, For You or one without its content
  useEndSignOutLeaveOnNavigation();

  useEffect(() => {
    setIsClient(true);
  }, []);

  const manabarsData = useLoggedUserManabars();
  const { data } = useUnreadNotifications(user.username);
  const isIdle = useIdleAfterLoad();
  const [isSearchTouched, setIsSearchTouched] = useState(false);
  const handleSearchTouched = useCallback(() => setIsSearchTouched(true), []);
  const { data: hiveSense } = useQuery({
    queryKey: ['hivesense-api'],
    queryFn: () => getHiveSenseStatus(),
    enabled: isIdle || isSearchTouched,
    refetchOnWindowFocus: false,
    refetchOnMount: false
  });
  const upvotePercent = manabarsData?.upvote.percentageValue ?? 0;
  const downvotePercent = manabarsData?.downvote.percentageValue ?? 0;
  const rcPercent = manabarsData?.rc.percentageValue ?? 0;

  const fullIn = (cooldown: Date) => t('navigation.manabars.full_in', { time: hoursAndMinutes(cooldown, t) });
  const resourceCreditsTooltip = manabarsData ? (
    // Unmounts at once when closed, as TooltipContainer's labels do.
    <TooltipContent className="flex flex-col bg-background-tertiary data-[state=closed]:animate-none">
      <span>{t('navigation.manabars.resource_credits')}</span>
      <div className="flex flex-col text-blue-600">
        <span>{t('navigation.manabars.rc_level', { value: manabarsData.rc.percentageValue })}</span>
        {manabarsData.rc.percentageValue !== 100 ? (
          <span>{fullIn(manabarsData.rc.cooldown)}</span>
        ) : null}
      </div>
      <div className="flex flex-col text-green-600">
        <span>{t('navigation.manabars.voting_power', { value: manabarsData.upvote.percentageValue })}</span>
        {manabarsData?.upvote.percentageValue !== 100 ? (
          <span>{fullIn(manabarsData.upvote.cooldown)}</span>
        ) : null}
      </div>
      <div className="flex flex-col text-destructive">
        <span>{t('navigation.manabars.downvote_power', { value: manabarsData.downvote.percentageValue })}</span>
        {manabarsData.downvote.percentageValue !== 100 ? (
          <span>{fullIn(manabarsData.downvote.cooldown)}</span>
        ) : null}
      </div>
    </TooltipContent>
  ) : null;

  const [isNavHidden, setIsNavHidden] = useState(false);
  let lastScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
  useEffect(() => {
    const handleScroll = () => {
      if (lastScrollY < window.scrollY) {
        setIsNavHidden(true);
      } else {
        setIsNavHidden(false);
      }
      lastScrollY = window.scrollY;
    };
    window.addEventListener('scroll', handleScroll);

    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);
  // Lets sticky elements below the header (the post editor's toolbar) follow it; set before paint
  // so their transition starts in the same frame as the header's
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty(SITE_HEADER_OFFSET_VAR, isNavHidden ? HIDDEN_HEADER_VISIBLE_HEIGHT : HEADER_HEIGHT);
    return () => {
      root.removeProperty(SITE_HEADER_OFFSET_VAR);
    };
  }, [isNavHidden]);
  return (
    <header
      className={clsx(
        'sticky top-0 z-40 w-full bg-background shadow-xs transition duration-500 ease-in-out',
        {
          'translate-y-[-56px]': isNavHidden
        }
      )}
      translate="no"
    >
      <div className="container flex h-16 w-full items-center justify-between">
        <Link href="/" className={clsx('flex items-center space-x-2', HEADER_FOCUS_RING)}>
          <Icons.hive className="h-6 w-6" />
          <div className="flex flex-col md:flex-row">
            <span className="font-bold sm:inline-block">{siteConfig.name}</span>
            {siteConfig.chainEnv !== 'mainnet' && (
              <span className="text-xs uppercase text-destructive">{siteConfig.chainEnv}</span>
            )}
          </div>
        </Link>

        <MainNav />
        <div className="flex items-center space-x-2 sm:space-x-4">
          <nav className="flex items-center space-x-1">
            {!isClient ? (
              <Skeleton className="mx-1 hidden h-9 w-32 sm:block" />
            ) : !user?.isLoggedIn ? (
              <div className="mx-1 hidden gap-1 sm:flex">
                <DialogLogin>
                  <Button
                    variant="ghost"
                    className="whitespace-nowrap text-base hover:text-destructive"
                    data-testid="login-btn"
                  >
                    {t('navigation.main_nav_bar.login')}
                  </Button>
                </DialogLogin>
                <Link
                  href="https://signup.hive.io/"
                  className={cn(buttonVariants({ variant: 'redHover' }), 'whitespace-nowrap')}
                  data-testid="signup-btn"
                >
                  {t('navigation.main_nav_bar.sign_up')}
                </Link>
              </div>
            ) : null}
            <div
              className="hidden lg:block"
              onFocusCapture={handleSearchTouched}
              onPointerDownCapture={handleSearchTouched}
            >
              {pathname === '/search' ? (
                <SearchButton aiTag={!!hiveSense} />
              ) : (
                <ModeSwitchInput aiAvailable={!!hiveSense} t={t} />
              )}
            </div>
            <SearchButton aiTag={!!hiveSense} className="lg:hidden" />
            <TooltipContainer title={t('navigation.main_nav_bar.create_post')}>
              {user?.isLoggedIn ? (
                <Link
                  href="/submit.html"
                  className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'h-10 w-10 px-0')}
                  aria-label={t('navigation.main_nav_bar.create_post')}
                  data-testid="nav-pencil"
                >
                  <Icons.pencil className="h-5 w-5" aria-hidden="true" />
                </Link>
              ) : (
                <GuestWritePostTrigger>
                  {(onClick) => (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-10 w-10 px-0"
                      aria-label={t('navigation.main_nav_bar.create_post')}
                      onClick={onClick}
                      data-testid="nav-pencil"
                    >
                      <Icons.pencil className="h-5 w-5" aria-hidden="true" />
                    </Button>
                  )}
                </GuestWritePostTrigger>
              )}
            </TooltipContainer>
            {!isClient ? (
              <Skeleton className="h-10 w-10 rounded" />
            ) : !user?.isLoggedIn ? (
              <>
                {/* Mobile login icon - visible only on xs screens */}
                <DialogLogin>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-10 w-10 px-0 sm:hidden"
                    data-testid="login-btn-mobile"
                  >
                    <Icons.user className="h-5 w-5" />
                    <span className="sr-only">{t('navigation.main_nav_bar.login')}</span>
                  </Button>
                </DialogLogin>
                {/* Theme toggle - hidden on mobile */}
                <div className="hidden sm:block">
                  <ModeToggle>
                    <Button variant="ghost" size="sm" className="h-10 w-full px-2" data-testid="theme-mode">
                      <Icons.sun className="rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
                      <Icons.moon className="absolute rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
                      <span className="sr-only">{t('navigation.main_nav_bar.theme')}</span>
                    </Button>
                  </ModeToggle>
                </div>
              </>
            ) : null}
            {!isClient && !user?.isLoggedIn ? (
              <Skeleton className="h-9 w-9 rounded-full hidden sm:block" />
            ) : !user?.isLoggedIn ? (
              <div className="hidden sm:block">
                <LangToggle className="px-2" />
              </div>
            ) : null}

            {!isClient ? (
              <Skeleton className="h-9 w-9 rounded-full" />
            ) : (
              <>
                {user.isLoggedIn ? (
                  <UserMenu user={user} notifications={data?.unread} tooltip={resourceCreditsTooltip}>
                    <button
                      type="button"
                      data-testid="profile-avatar-button"
                      aria-label={loginAuthority.accountMenu}
                      className={clsx(
                        'group relative inline-flex w-fit cursor-pointer items-center justify-center rounded-full',
                        AVATAR_FOCUS_RING
                      )}
                    >
                      {data && data.unread !== 0 ? (
                        <div className="absolute bottom-auto left-auto right-0 top-0.5 z-50 inline-block -translate-y-1/2 translate-x-2/4 rotate-0 skew-x-0 skew-y-0 scale-x-100 scale-y-100 whitespace-nowrap rounded-full bg-destructive-icon px-1.5 py-1 text-center align-baseline text-xs font-bold leading-none text-white">
                          {data.unread}
                        </div>
                      ) : null}
                      {/* Default state: RC ring only */}
                      <ManabarRing
                        percentage={rcPercent}
                        color="#0088FE"
                        size={48}
                        thickness={6}
                        className="absolute z-20 group-hover:invisible group-hover:delay-300 group-hover:duration-300 group-hover:animate-out group-hover:zoom-out-75"
                      />

                      {/* Hover state: Three concentric rings */}
                      <ManabarRing
                        percentage={downvotePercent}
                        color="#C01000"
                        size={43}
                        thickness={3.5}
                        className="invisible absolute z-20 group-hover:visible group-hover:delay-300 group-hover:duration-300 group-hover:animate-in group-hover:zoom-in-50"
                      />
                      <ManabarRing
                        percentage={upvotePercent}
                        color="#00C040"
                        size={50}
                        thickness={3.5}
                        className="invisible absolute z-10 group-hover:visible group-hover:delay-300 group-hover:duration-300 group-hover:animate-in group-hover:zoom-in-50"
                      />
                      <ManabarRing
                        percentage={rcPercent}
                        color="#0088FE"
                        size={57}
                        thickness={3.5}
                        className="invisible absolute group-hover:visible group-hover:delay-300 group-hover:duration-300 group-hover:animate-in group-hover:zoom-in-50"
                      />
                      <Avatar className="z-30 flex h-9 w-9 items-center justify-center overflow-hidden rounded-full">
                        <AvatarImage
                          className="h-full w-full object-cover"
                          src={avatarUrl}
                          alt={t('global.profile_picture')}
                        />
                        <AvatarFallback>
                          <img
                            className="h-full w-full object-cover"
                            src={avatarUrl}
                            alt={t('global.profile_picture')}
                          />
                        </AvatarFallback>
                      </Avatar>
                      <LoginKeyBadge authority={loginAuthority.authority} />
                    </button>
                  </UserMenu>
                ) : isLiteEnabled() ? (
                  <LiteIdentityMenu />
                ) : null}
              </>
            )}

            <Sidebar />
          </nav>
        </div>
      </div>
      {isLiteEnabled() ? <LiteDeviceExpiryBanner /> : null}
    </header>
  );
};

export default MainBar;
