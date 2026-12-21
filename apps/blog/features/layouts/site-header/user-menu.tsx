import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@ui/components/dropdown-menu';
import { ReactNode, useCallback, useRef, useState } from 'react';
import ThemeSubmenu from '../theme-submenu';
import { Link } from '@hive/ui';
import BasePathLink from '../../../components/base-path-link';
import { Icons } from '@ui/components/icons';
import { Skeleton } from '@ui/components/skeleton';
import LangSubmenu from '../lang-submenu';
import { useLogout } from '@smart-signer/lib/auth/use-logout';
import env from '@beam-australia/react-env';
import { KeyType, User } from '@smart-signer/types/common';
import SafeStorageSessionNote from '@smart-signer/components/safe-storage-session-note';
import { useSafeStorageLockNotice } from '@smart-signer/lib/auth/use-safe-storage-lock';
import { useTranslation } from '@/blog/i18n/client';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@ui/components/tooltip';
import { useDismissOnPointerDownOutside } from '@ui/hooks/use-dismiss-on-pointer-down-outside';
import DialogLogin from '@/blog/components/dialog-login';
import AccountSwitcher from '@smart-signer/components/account-switcher';
import LoginMethodIcon from '@smart-signer/components/login-method-icon';
import LoginKeyAction from './login-key-action';
import { useLoginAuthorityLabels } from './use-login-authority-labels';
import { useAddSafeStorageKey } from '@smart-signer/lib/auth/use-add-safe-storage-key';
import { useKeyProtection } from '@smart-signer/lib/auth/use-key-protection';
import KeyProtectionMenuItem from '@smart-signer/components/key-protection-menu-item';
import ActiveCheckMenuItem from '@smart-signer/components/active-check-menu-item';
import PasskeyUnlockMenuItem from '@smart-signer/components/passkey-unlock-menu-item';
import { usePathname } from 'next/navigation';
import { startSignOutLeave } from '@/blog/features/tags-pages/sign-out-leave';
import { useLocale } from '@ui/components/locale-context';
import { formatNumber } from '@ui/lib/locale-format';

/** What the login dialog opened from the menu signs in: any account, or this one with a given key */
type LoginDialogTarget = { username?: string; keyType?: KeyType };

/**
 * The header's account menu. `children` is its trigger: a single focusable element (a `<button>`)
 * that opens the menu and shows `tooltip` (a `TooltipContent`) on hover and focus.
 */
const UserMenu = ({
  children,
  user,
  notifications,
  tooltip
}: {
  children: ReactNode;
  user: User;
  notifications?: number;
  tooltip?: ReactNode;
}) => {
  const onLogout = useLogout();
  useSafeStorageLockNotice(user);
  const keyProtection = useKeyProtection(user);
  const pathname = usePathname();
  const walletHost = env('WALLET_ENDPOINT');
  const { t } = useTranslation('common_blog');
  const { locale } = useLocale();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // Opened, the menu reads the keys safe storage holds, as the header does once signing started it
  const { authority, isPending: isAuthorityPending, chip } = useLoginAuthorityLabels(user, { deferSafeStorage: !isMenuOpen });
  const addKey = useAddSafeStorageKey(user);
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  // Kept when the dialog closes, so its content does not change while it animates out
  const [loginTarget, setLoginTarget] = useState<LoginDialogTarget>({});
  const openAddAccount = useCallback(() => {
    setLoginTarget({});
    setIsLoginOpen(true);
  }, []);
  const openKeyLogin = useCallback(
    (keyType: KeyType) => {
      setLoginTarget({ username: user.username, keyType });
      setIsLoginOpen(true);
    },
    [user.username]
  );
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);
  // Set while the closing menu hands focus back to the trigger, a focus that is not the user's
  const isReturningFocusRef = useRef(false);
  const markFocusReturn = useCallback(() => {
    isReturningFocusRef.current = true;
    // Radix focuses the trigger synchronously, after this handler, in the same event dispatch
    queueMicrotask(() => {
      isReturningFocusRef.current = false;
    });
  }, []);
  const onTooltipOpenChange = useCallback((open: boolean) => {
    if (open && isReturningFocusRef.current) return;
    setIsTooltipOpen(open);
  }, []);
  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  const menuPress = useDismissOnPointerDownOutside(isMenuOpen, closeMenu);

  // One element is both triggers, so keyboard activation, aria-haspopup/aria-expanded and focus
  // return all belong to the menu. The menu content stays outside the TooltipTrigger (React would
  // bubble its focus events through the portal and open the tooltip above the menu, where it takes
  // the first Esc), and the tooltip is held closed while the menu is open and does not open on the
  // focus the menu returns to the trigger as it closes (hover, and Tab back to it, still open it).
  return (
    <>
      <DropdownMenu open={isMenuOpen} onOpenChange={setIsMenuOpen}>
        <TooltipProvider>
          <Tooltip open={isTooltipOpen && !isMenuOpen} onOpenChange={onTooltipOpenChange}>
            <DropdownMenuTrigger asChild {...menuPress}>
              <TooltipTrigger asChild>{children}</TooltipTrigger>
            </DropdownMenuTrigger>
            {tooltip}
          </Tooltip>
        </TooltipProvider>
        <DropdownMenuContent
          className="w-56 bg-background-secondary"
          data-testid="user-profile-menu-content"
          onCloseAutoFocus={markFocusReturn}
          {...menuPress}
        >
          <DropdownMenuLabel className="flex w-full items-center justify-between">
            <div className="flex flex-col items-start gap-1">
              <span data-testid="user-name-in-profile-menu">{user.username}</span>
              {/* Until the stored keys are read, the session's own key alone would tell the others missing */}
              {isAuthorityPending ? (
                <Skeleton className="h-5 w-24 rounded-full" aria-busy="true" data-testid="login-authority-chip-pending" />
              ) : (
                <span
                  className="rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground"
                  data-testid="login-authority-chip"
                >
                  {chip}
                </span>
              )}
              <SafeStorageSessionNote user={user} className="text-xs font-normal text-muted-foreground" />
            </div>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <div
                    className="flex items-center space-x-2"
                    data-testid="login-method-indicator"
                  >
                    <LoginMethodIcon loginType={user.loginType} />
                    <div className="flex flex-col text-sm font-semibold" data-testid="login-method-wordmark">
                      <span>Hive</span>
                      {/* eslint-disable-next-line @hive/i18n/no-untranslated-text -- the "Hive Blog" wordmark */}
                      <span className="text-destructive">Blog</span>
                    </div>
                  </div>
                </TooltipTrigger>
                <TooltipContent>
                  <p>
                    {t('navigation.user_menu.logged_in_with', {
                      method: t(`navigation.user_menu.login_method.${user.loginType}`)
                    })}
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </DropdownMenuLabel>
          {!isAuthorityPending && (
            <LoginKeyAction authority={authority} onSwitchKey={openKeyLogin} onAddKey={addKey} />
          )}
          <KeyProtectionMenuItem keyProtection={keyProtection} />
          <ActiveCheckMenuItem user={user} />
          <PasskeyUnlockMenuItem user={user} />

          <AccountSwitcher user={user} onAddAccount={openAddAccount} t={t} />

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <BasePathLink href={`/@${user.username}`} data-testid="user-profile-menu-profile-link">
              <DropdownMenuItem className="cursor-pointer">
                <Icons.user className="me-2" />
                <span className="w-full">{t('navigation.user_menu.profile')}</span>
              </DropdownMenuItem>
            </BasePathLink>
            <Link href={`/@${user.username}/notifications`} data-testid="user-profile-menu-notifications-link">
              <DropdownMenuItem className="cursor-pointer">
                <Icons.clock className="me-2" />
                <span className="w-full">
                  {notifications
                    ? t('navigation.user_menu.notifications_count', { value: formatNumber(notifications, locale) })
                    : t('navigation.user_menu.notifications')}
                </span>
              </DropdownMenuItem>
            </Link>
            <Link href={`/@${user.username}/comments`} data-testid="user-profile-menu-comments-link">
              <DropdownMenuItem className="cursor-pointer">
                <Icons.comment className="me-2" />
                <span className="w-full">{t('navigation.user_menu.comments')}</span>
              </DropdownMenuItem>
            </Link>
            <Link href={`/@${user.username}/replies`} data-testid="user-profile-menu-replies-link">
              <DropdownMenuItem className="cursor-pointer">
                <Icons.undo className="me-2" />
                <span className="w-full">{t('navigation.user_menu.replies')}</span>
              </DropdownMenuItem>
            </Link>
            <ThemeSubmenu />
            <LangSubmenu />
            {/* The link itself is the menu item, so Enter on it follows the link */}
            <DropdownMenuItem className="cursor-pointer" asChild>
              <Link
                target="_blank"
                href={`${walletHost}/@${user.username}/transfers`}
                className="flex w-full items-center"
                data-testid="user-profile-menu-wallet-link"
              >
                <Icons.wallet className="me-2" />
                <span className="w-full">{t('navigation.user_menu.wallet')}</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer">
              <Link
                href=""
                onClick={async (e) => {
                  e.preventDefault();
                  await onLogout(() => startSignOutLeave(pathname));
                }}
                className="flex w-full items-center"
                data-testid="user-profile-menu-logout-link"
              >
                <Icons.doorOpen className="me-2" />
                <span className="w-full">{t('navigation.user_menu.logout')}</span>
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Outside the menu, which unmounts its content when it closes */}
      <DialogLogin
        open={isLoginOpen}
        onOpenChange={setIsLoginOpen}
        username={loginTarget.username}
        keyType={loginTarget.keyType}
      />
    </>
  );
};
export default UserMenu;
