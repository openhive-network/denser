import { Button } from '@ui/components/button';
import { Icons } from '@ui/components/icons';
import { Sheet, SheetContent, SheetTrigger, SheetClose, SheetTitle } from '@ui/components/sheet';
import { Link } from '@hive/ui';
import BasePathLink from '../../components/base-path-link';
import { Separator } from '@ui/components/separator';
import { ReactNode, useState, useId } from 'react';
import { useTriggerTooltipSkippingFocusReturn } from '@ui/hooks/use-trigger-tooltip-skipping-focus-return';
import { useTranslation } from '@/blog/i18n/client';
import env from '@beam-australia/react-env';
import DialogLogin from '../../components/dialog-login';
import { getLogger } from '@ui/lib/logging';
import { siteConfig } from '@ui/config/site';
import TooltipContainer from '@ui/components/tooltip-container';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { explorerUrl } from './lib/explorer-url';
import { accountRecoveryUrl } from '@ui/lib/account-recovery-url';

const ITEM_CONTENT_CLASS = 'flex h-full w-full items-center gap-1 p-4 text-sm font-semibold';

const Item = ({
  href,
  children,
  target = false,
  disabled = false,
  disabledReason
}: {
  href: string;
  children: ReactNode;
  target?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) => {
  const reasonId = useId();
  return (
    <li className="cursor-pointer border-b-2 border-border text-foreground hover:border-destructive hover:bg-background-secondary dark:hover:border-destructive">
      {disabled ? (
        <>
          <span
            role="link"
            aria-disabled="true"
            aria-describedby={disabledReason ? reasonId : undefined}
            tabIndex={0}
            title={disabledReason}
            className="flex h-full w-full cursor-not-allowed items-center gap-1 p-4 text-sm font-semibold opacity-50 hover:border-border"
          >
            {children}
          </span>
          {disabledReason ? (
            <span id={reasonId} className="sr-only">
              {disabledReason}
            </span>
          ) : null}
        </>
      ) : (
        <SheetClose asChild className={ITEM_CONTENT_CLASS}>
          {target ? (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ) : (
            <BasePathLink href={href}>{children}</BasePathLink>
          )}
        </SheetClose>
      )}
    </li>
  );
};
const logger = getLogger('app');

const Sidebar = () => {
  const { user } = useUserClient();
  const { t } = useTranslation('common_blog');
  const walletHost = env('WALLET_ENDPOINT');
  const recoveryUrl = accountRecoveryUrl(env('ACCOUNT_RECOVERY_URL'));
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // The focus the closing sheet returns to its button would open the tooltip over the page below
  const { isTooltipOpen, onTooltipOpenChange, onMenuCloseAutoFocus } = useTriggerTooltipSkippingFocusReturn(isMenuOpen);
  return (
    <Sheet open={isMenuOpen} onOpenChange={setIsMenuOpen}>
      <TooltipContainer
        title={t('navigation.main_nav_bar.menu_panel')}
        open={isTooltipOpen}
        onOpenChange={onTooltipOpenChange}
      >
        <SheetTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="h-10 w-10 px-0"
            aria-label={t('navigation.main_nav_bar.menu_panel')}
            data-testid="nav-sidebar-menu-button"
          >
            <Icons.sidebarOpen className="h-5 w-5" aria-hidden="true" />
          </Button>
        </SheetTrigger>
      </TooltipContainer>
      <SheetContent
        position="right"
        size="sm"
        className="w-3/4 overflow-auto px-0 pt-12 md:w-1/4"
        data-testid="nav-sidebar-menu-content"
        onCloseAutoFocus={onMenuCloseAutoFocus}
      >
        <SheetTitle className="sr-only">{t('navigation.main_nav_bar.menu_panel')}</SheetTitle>
        <div className="flex flex-col">
          <ul className="flex flex-col">
            {!user?.isLoggedIn && (
              <li className="cursor-pointer border-b-2 border-border text-foreground hover:border-destructive hover:bg-background-secondary dark:hover:border-destructive">
                <DialogLogin>
                  <button type="button" className={ITEM_CONTENT_CLASS}>
                    {t('navigation.main_nav_bar.login')}
                  </button>
                </DialogLogin>
              </li>
            )}
            {!user?.isLoggedIn && (
              <li className="cursor-pointer border-b-2 border-border text-foreground hover:border-destructive hover:bg-background-secondary dark:hover:border-destructive">
                <SheetClose asChild className={ITEM_CONTENT_CLASS}>
                  <Link href="https://signup.hive.io/" target="_blank" rel="noopener noreferrer">
                    {t('navigation.main_nav_bar.sign_up')}
                    <Icons.forward className="w-4" />
                  </Link>
                </SheetClose>
              </li>
            )}
            {!user?.isLoggedIn && <Separator className="my-2 sm:hidden" />}
            <Item href="/welcome">{t('navigation.sidebar.welcome')}</Item>
            <Item href="/faq.html">{t('navigation.sidebar.faq')}</Item>
            <Item href={explorerUrl(env('EXPLORER_DOMAIN'), user)} target>
              {t('navigation.explore_nav.blockexplorer')}
              <Icons.forward className="w-4" />
            </Item>
            <Separator className="my-2" />
            {recoveryUrl && (
              <Item href={recoveryUrl} target>
                {t('navigation.sidebar.stolen_account_recovery')}
                <Icons.forward className="w-4" />
              </Item>
            )}
            <Item
              href={`${walletHost}/${user.username}/password`}
              target
              disabled={!user?.isLoggedIn}
              disabledReason={t('navigation.sidebar.login_required')}
            >
              {t('navigation.sidebar.change_account_password')}
              <Icons.forward className="w-4" />
            </Item>
            <Item href={`${walletHost}/~witnesses`} target>
              {t('navigation.sidebar.vote_for_witnesses')}
              <Icons.forward className="w-4" />
            </Item>
            <Item href={`${walletHost}/proposals`} target>
              {t('navigation.sidebar.hive_proposals')}
              <Icons.forward className="w-4" />
            </Item>
            <Separator className="my-2" />
            <Item href={siteConfig.chatAppUrl} target>
              {siteConfig.chatProvider === 'matrix' ? t('chat_widget.chat') : t('navigation.sidebar.openhive_chat')}{' '}
              <Icons.forward className="w-4" />
            </Item>
            <Separator className="my-2" />
            <Item href="https://developers.hive.io" target>
              {t('navigation.sidebar.developer_portal')} <Icons.forward className="w-4" />
            </Item>
            <Item href="https://hive.io/whitepaper.pdf" target>
              {t('navigation.sidebar.hive_whitepaper')} <Icons.forward className="w-4" />
            </Item>
            <Separator className="my-2" />
            <Item href="/privacy.html">{t('navigation.sidebar.privacy_policy')}</Item>
            <Item href={`/healthchecker`}>{t('navigation.sidebar.healthchecker')}</Item>
            <Item href="/tos.html">{t('navigation.sidebar.terms_of_service')}</Item>
            <span className="text-center text-xs font-light">
              {t('navigation.sidebar.version', { version: env('GIT_COMMIT_SHA')?.slice(0, 8) })}
            </span>
          </ul>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default Sidebar;
