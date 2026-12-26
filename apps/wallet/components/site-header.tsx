'use client';

import { Button } from '@ui/components/button';
import { Icons } from '@ui/components/icons';
import { FC, useState, useEffect } from 'react';
import Sidebar from './sidebar';
import ModeToggle from './mode-toggle';
import { Link } from '@hive/ui';
import DialogLogin from './dialog-login';
import LangToggle from '@/wallet/components/lang-toggle';
import { useTranslation } from '@/wallet/i18n/client';
import { getLogger } from '@ui/lib/logging';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import UserMenu from './user-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@ui/components';
import { useQuery } from '@tanstack/react-query';
import { findRcAccounts } from '../lib/hive';
import { TooltipContent } from '@hive/ui/components/tooltip';
import type { RcAccount } from '@hiveio/wax';
import { siteConfig } from '@ui/config/site';
import WitnessVoteExpiryWarning from './witness-vote-expiry-warning';
import { getAccount } from '@transaction/lib/hive-api';
import { useUserAvatarUrl } from '@hive/ui';
import dynamic from 'next/dynamic';
import LoginKeyBadge from './login-key-badge';
import { useLoginAuthorityLabels } from './use-login-authority-labels';

// recharts is shown to logged-in users only: keep it out of the chunks every page loads.
const RcRingChart = dynamic(() => import('./rc-ring-chart'), { ssr: false });

const logger = getLogger('app');

const calculateRcStats = (userRc: RcAccount[]) => {
  const manaRegenerationTime = 432000;
  const currentTime = parseInt((new Date().getTime() / 1000).toFixed(0));
  const stats = {
    resourceCreditsPercent: 0,
    resourceCreditsWaitTime: 0
  };

  const maxRcMana = parseFloat(String(userRc[0].max_rc));
  const rcManaElapsed = currentTime - userRc[0].rc_manabar.last_update_time;
  let currentRcMana =
    parseFloat(String(userRc[0].rc_manabar.current_mana)) +
    (rcManaElapsed * maxRcMana) / manaRegenerationTime;
  if (currentRcMana > maxRcMana) {
    currentRcMana = maxRcMana;
  }
  stats.resourceCreditsPercent = Math.round((currentRcMana * 100) / maxRcMana);
  stats.resourceCreditsWaitTime = ((100 - stats.resourceCreditsPercent) * manaRegenerationTime) / 100;

  return stats;
};
const SiteHeader: FC = () => {
  const { t } = useTranslation('common_wallet');
  const { user } = useUserClient();
  // On every page: reading safe storage's keys would load wax; the menu reads them when opened, and
  // until then the keys this device last read are named
  const loginAuthority = useLoginAuthorityLabels(user, { deferSafeStorage: true });
  const avatarUrl = useUserAvatarUrl(user?.username || '', 'small');
  const [isClient, setIsClient] = useState(false);
  useEffect(() => {
    setIsClient(true);
  }, []);
  const { data: rcData } = useQuery({
    queryKey: [['findRcAcconut', user?.username]],
    queryFn: () => findRcAccounts(user?.username || ''),
    enabled: !!user?.username
  });
  const { data: accountData } = useQuery({
    queryKey: [['accountData', user?.username]],
    queryFn: () => getAccount(user?.username || ''),
    enabled: !!user?.username
  });
  const stats = rcData
    ? calculateRcStats(rcData.rc_accounts)
    : {
        resourceCreditsPercent: 0,
        resourceCreditsWaitTime: 0
      };
  const chartAngle = (360 * stats.resourceCreditsPercent) / 100;

  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background shadow-xs">
      <div className="container flex h-14 w-full items-center justify-between px-0 pl-1 md:px-8">
        <Link
          href="/"
          className="keychainify-checked flex shrink-0 items-center space-x-2 md:mr-6"
          aria-label={t('navigation.main_nav_bar.home')}
        >
          <Icons.walletlogo className="w-24 md:w-32" aria-hidden="true" />
          {siteConfig.chainEnv !== 'mainnet' && (
            <span className="hidden text-xs uppercase text-background md:block">{siteConfig.chainEnv}</span>
          )}
        </Link>
        <div className="flex min-w-0 items-center space-x-2 sm:space-x-4">
          <nav className="flex min-w-0 items-center space-x-1">
            {isClient && user && !user?.isLoggedIn ? (
              <div className="mx-1 hidden gap-1 sm:flex">
                <DialogLogin>
                  <Button variant="ghost" className="whitespace-nowrap text-base hover:text-destructive">
                    {t('navigation.main_nav_bar.login')}
                  </Button>
                </DialogLogin>
                <Link href="https://signup.hive.io/">
                  <Button variant="redHover" className="whitespace-nowrap">
                    {t('navigation.main_nav_bar.sign_up')}
                  </Button>
                </Link>
              </div>
            ) : null}
            {isClient && user?.isLoggedIn && (
              <div className="mr-2 flex min-w-0 items-center gap-x-3 text-sm md:mr-4 md:text-base">
                <Link href="/proposals" className="min-w-0 truncate" title={t('global.proposals')}>
                  {t('global.proposals')}
                </Link>
                <Link href="/~witnesses" className="min-w-0 truncate" title={t('global.witnesses')}>
                  {t('global.witnesses')}
                </Link>
              </div>
            )}
            {isClient && !user?.isLoggedIn ? (
              <ModeToggle>
                <Button variant="ghost" size="sm" className="h-10 w-full px-0" data-testid="theme-mode">
                  <Icons.sun className="rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
                  <Icons.moon className="absolute rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
                  <span className="sr-only">{t('navigation.main_nav_bar.theme')}</span>
                </Button>
              </ModeToggle>
            ) : null}
            {isClient && !user?.isLoggedIn ? <LangToggle /> : null}
            {isClient && user?.isLoggedIn ? (
              <div className="relative inline-flex w-fit shrink-0 cursor-pointer items-center justify-center">
                <WitnessVoteExpiryWarning expirationTime={accountData?.governance_vote_expiration_ts} />
                <UserMenu
                  user={user}
                  tooltip={
                    <TooltipContent className="flex flex-col">
                      <span>{t('resource_credits.title')}</span>
                      <span>{t('resource_credits.rc_level', { value: stats.resourceCreditsPercent })}</span>
                      {stats.resourceCreditsWaitTime !== 0 ? (
                        <span>
                          {t('resource_credits.full_in_hours', { hours: stats.resourceCreditsWaitTime / 3600 })}
                        </span>
                      ) : null}
                    </TooltipContent>
                  }
                >
                  <button
                    type="button"
                    data-testid="profile-avatar-button"
                    aria-label={loginAuthority.accountMenu}
                    className="relative inline-flex w-fit cursor-pointer items-center justify-center rounded-full"
                  >
                    <div className="absolute cursor-pointer">
                      <RcRingChart angle={chartAngle} />
                    </div>
                    <Avatar>
                      <AvatarImage src={avatarUrl} alt={t('global.profile_picture')} />
                      <AvatarFallback>
                        <Icons.user />
                      </AvatarFallback>
                    </Avatar>
                    <LoginKeyBadge authority={loginAuthority.authority} />
                  </button>
                </UserMenu>
              </div>
            ) : null}
            <Sidebar />
          </nav>
        </div>
      </div>
    </header>
  );
};

export default SiteHeader;
