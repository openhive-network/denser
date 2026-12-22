import { Button } from '@ui/components/button';
import { Icons } from '@ui/components/icons';
import { Sheet, SheetContent, SheetTrigger, SheetClose, SheetTitle } from '@ui/components/sheet';
import { Link } from '@hive/ui';
import { Separator } from '@ui/components/separator';
import { ReactNode, useState } from 'react';
import { useTriggerTooltipSkippingFocusReturn } from '@ui/hooks/use-trigger-tooltip-skipping-focus-return';
import { useTranslation } from '@/wallet/i18n/client';
import DialogLogin from './dialog-login';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { getLogger } from '@ui/lib/logging';
import { siteConfig } from '@ui/config/site';
import TooltipContainer from '@ui/components/tooltip-container';
import env from '@beam-australia/react-env';

const ITEM_CONTENT_CLASS = 'flex h-full w-full items-center gap-1 p-4 text-sm font-semibold';

const Item = ({
  href,
  children,
  target = false
}: {
  href: string;
  children: ReactNode;
  target?: boolean;
}) => {
  return (
    <li className="cursor-pointer border-b-2 border-white text-foreground hover:border-red-600 hover:bg-slate-100 dark:border-slate-950 dark:hover:border-red-600 dark:hover:bg-slate-900">
      <SheetClose asChild className={ITEM_CONTENT_CLASS}>
        <Link
          href={href}
          target={target ? '_blank' : undefined}
          rel={target ? 'noopener noreferrer' : undefined}
        >
          {children}
        </Link>
      </SheetClose>
    </li>
  );
};
const logger = getLogger('app');

const Sidebar = () => {
  const { t } = useTranslation('common_wallet');
  const { user } = useUserClient();
  const envURL = env('BLOG_DOMAIN');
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
            className="h-10 w-10 shrink-0 px-0"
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
        className="w-5/6 overflow-auto px-0 pt-12 md:w-2/6"
        data-testid="nav-sidebar-menu-content"
        onCloseAutoFocus={onMenuCloseAutoFocus}
      >
        <SheetTitle className="sr-only">{t('navigation.main_nav_bar.menu_panel')}</SheetTitle>
        <div className="flex flex-col">
          <ul className="flex flex-col">
            {!user?.isLoggedIn && (
              <li className="cursor-pointer border-b-2 border-white text-foreground hover:border-red-600 hover:bg-slate-100 dark:border-slate-950 dark:hover:border-red-600 dark:hover:bg-slate-900 sm:hidden">
                <DialogLogin>
                  <button type="button" className={ITEM_CONTENT_CLASS}>
                    {t('navigation.main_nav_bar.login')}
                  </button>
                </DialogLogin>
              </li>
            )}
            {!user?.isLoggedIn && (
              <li className="cursor-pointer border-b-2 border-white text-foreground hover:border-red-600 hover:bg-slate-100 dark:border-slate-950 dark:hover:border-red-600 dark:hover:bg-slate-900 sm:hidden">
                <SheetClose asChild className={ITEM_CONTENT_CLASS}>
                  <Link href="https://signup.hive.io/" target="_blank" rel="noopener noreferrer">
                    {t('navigation.main_nav_bar.sign_up')}
                    <Icons.forward className="w-4" />
                  </Link>
                </SheetClose>
              </li>
            )}
            {!user?.isLoggedIn && <Separator className="my-2 sm:hidden" />}
            <Item href={`${envURL}/welcome`} target>
              {t('navigation.sidebar.welcome')}
            </Item>
            <Item href={`${envURL}/faq.html`} target>
              {t('navigation.sidebar.faq')}
            </Item>
            <Item href="/market">{t('navigation.sidebar.currency_market')}</Item>
            <Separator className="my-2" />
            <Item href="/~witnesses">{t('navigation.sidebar.vote_for_witnesses')}</Item>
            <Item href="/proposals">{t('navigation.sidebar.hive_proposals')}</Item>
            <Separator className="my-2" />

            <li className="p-4 text-sm text-slate-500">{t('navigation.sidebar.third_party_exchanges')}</li>
            <Item href="https://ionomy.com" target>
              {t('navigation.sidebar.ionomy')}
              <Icons.forward className="w-4" />
            </Item>
            <Separator className="my-2" />
            <Item href={siteConfig.chatAppUrl} target>
              {t('navigation.sidebar.openhive_chat')} <Icons.forward className="w-4" />
            </Item>
            <Item href="https://hiveprojects.io/" target>
              {t('navigation.sidebar.apps_built_on_hive')} <Icons.forward className="w-4" />
            </Item>
            <Separator className="my-2" />
            <Item href="https://developers.hive.io" target>
              {t('navigation.sidebar.developer_portal')}
              <Icons.forward className="w-4" />
            </Item>
            <Item href="https://hive.io/whitepaper.pdf" target>
              {t('navigation.sidebar.hive_whitepaper')} <Icons.forward className="w-4" />
            </Item>
            <Separator className="my-2" />
            <Item href={`${envURL}/privacy.html`} target>
              {t('navigation.sidebar.privacy_policy')}
            </Item>
            <Item href={`/healthchecker`}>{t('navigation.sidebar.healthchecker')}</Item>
            <Item href={`${envURL}/tos.html`} target>
              {t('navigation.sidebar.terms_of_service')}
            </Item>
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
