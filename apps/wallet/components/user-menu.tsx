import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@ui/components/dropdown-menu';
import { ReactNode, useCallback, useState } from 'react';
import ThemeSubmenu from './theme-submenu';
import { Link } from '@hive/ui';
import { Icons } from '@ui/components/icons';
import { Skeleton } from '@ui/components/skeleton';
import LangSubmenu from './lang-submenu';
import { useLogout } from '@smart-signer/lib/auth/use-logout';
import env from '@beam-australia/react-env';
import { getLogger } from '@ui/lib/logging';
import { KeyType, User } from '@smart-signer/types/common';
import { useSafeStorageLockNotice } from '@smart-signer/lib/auth/use-safe-storage-lock';
import SafeStorageLockMark from '@smart-signer/components/safe-storage-lock-mark';
import { useTranslation } from '@/wallet/i18n/client';
import { Tooltip, TooltipProvider, TooltipTrigger } from '@ui/components/tooltip';
import { useDismissOnPointerDownOutside } from '@ui/hooks/use-dismiss-on-pointer-down-outside';
import { useTriggerTooltipSkippingFocusReturn } from '@ui/hooks/use-trigger-tooltip-skipping-focus-return';
import DialogLogin from './dialog-login';
import { useLoginAuthorityLabels } from './use-login-authority-labels';
import { useKeyProtection } from '@smart-signer/lib/auth/use-key-protection';
import { useSignInAgainRequests } from '@smart-signer/lib/auth/sign-in-again';
import KeyProtectionMenuItem from '@smart-signer/components/key-protection-menu-item';
import AccountSwitcher from '@smart-signer/components/account-switcher';
import { useRouter } from 'next/navigation';

const logger = getLogger('app');

/** What the login dialog opened from the menu signs in: any account, or this one with a given key */
type LoginDialogTarget = { username?: string; keyType?: KeyType };

/**
 * The header's account menu. `children` is its trigger: a single focusable element (a `<button>`)
 * that opens the menu and shows `tooltip` (a `TooltipContent`) on hover and focus.
 */
const UserMenu = ({ children, user, tooltip }: { children: ReactNode; user: User; tooltip?: ReactNode }) => {
  const onLogout = useLogout('/');
  useSafeStorageLockNotice(user);
  const keyProtection = useKeyProtection(user);
  const blogHost = env('BLOG_DOMAIN');
  const { t } = useTranslation('common_wallet');
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // Opened, the menu reads the keys safe storage holds, as the header does once signing started it
  const { isPending: isAuthorityPending, chip } = useLoginAuthorityLabels(user, { deferSafeStorage: !isMenuOpen });
  const router = useRouter();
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
  // A message whose operation needs a new sign-in (the session ended) opens it here
  useSignInAgainRequests(user.username, openKeyLogin);
  const showSwitchedWallet = useCallback(
    (switchedUser: User) => router.push(`/@${switchedUser.username}/transfers`),
    [router]
  );
  const { isTooltipOpen, onTooltipOpenChange, onMenuCloseAutoFocus } = useTriggerTooltipSkippingFocusReturn(isMenuOpen);
  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  const menuPress = useDismissOnPointerDownOutside(isMenuOpen, closeMenu);

  // One element is both triggers, so keyboard activation, aria-haspopup/aria-expanded and focus
  // return all belong to the menu. The menu content stays outside the TooltipTrigger (React would
  // bubble its focus events through the portal and open the tooltip above the menu, where it takes
  // the first Esc), and the tooltip is closed while the menu is open and does not come back as it
  // closes, neither from an earlier hover nor on the focus it returns to the trigger (hover, and Tab
  // back to it, afterwards still open it).
  return (
    <>
      <DropdownMenu open={isMenuOpen} onOpenChange={setIsMenuOpen}>
        <TooltipProvider>
          <Tooltip open={isTooltipOpen} onOpenChange={onTooltipOpenChange}>
            <DropdownMenuTrigger asChild {...menuPress}>
              <TooltipTrigger asChild>{children}</TooltipTrigger>
            </DropdownMenuTrigger>
            {tooltip}
          </Tooltip>
        </TooltipProvider>
        <DropdownMenuContent className="w-56 " onCloseAutoFocus={onMenuCloseAutoFocus} {...menuPress}>
          <DropdownMenuLabel className="flex w-full items-center justify-between">
            <div className="flex flex-col items-start gap-1">
              {/* A mark no taller than the name, on its line: appearing once the lock is known, it moves nothing */}
              <div className="flex items-center gap-1">
                <span>{user.username}</span>
                <SafeStorageLockMark user={user} />
              </div>
              {/* Until the stored keys are read, the session's own key alone would tell the others missing; the
                  placeholder has the chip's height (a text-xs line, its padding and border), so nothing moves */}
              {isAuthorityPending ? (
                <Skeleton className="h-[1.375rem] w-24 rounded-full" aria-busy="true" data-testid="login-authority-chip-pending" />
              ) : (
                <span
                  className="rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground"
                  data-testid="login-authority-chip"
                >
                  {chip}
                </span>
              )}
            </div>
            <Icons.walletlogo className=" w-20" />
          </DropdownMenuLabel>
          <KeyProtectionMenuItem keyProtection={keyProtection} />

          <AccountSwitcher user={user} onAddAccount={openAddAccount} onSwitched={showSwitchedWallet} t={t} />

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <Link href={`/@${user.username}/transfers`}>
              <DropdownMenuItem className="flex w-full cursor-pointer items-center">
                <Icons.wallet className="me-2" />
                <span className="w-full">{t('navigation.user_menu.wallet')}</span>
              </DropdownMenuItem>
            </Link>
            {/* The link itself is the menu item, so Enter on it follows the link */}
            <DropdownMenuItem className="cursor-pointer" asChild>
              <Link
                target="_blank"
                href={`${blogHost}/@${user.username}`}
                className="flex w-full items-center"
                data-testid="user-menu-blog-link"
              >
                <Icons.post className="me-2" />
                <span className="w-full">{t('navigation.user_menu.blog')}</span>
              </Link>
            </DropdownMenuItem>
            <ThemeSubmenu />
            <LangSubmenu />

            <Link href={`/@${user.username}/password`}>
              <DropdownMenuItem className="flex w-full cursor-pointer items-center">
                <Icons.keyRound className="me-2" />
                <span className="w-full">{t('navigation.user_menu.change_password')}</span>
              </DropdownMenuItem>
            </Link>
            <DropdownMenuItem className="cursor-pointer">
              <Link
                href=""
                onClick={async (e) => {
                  e.preventDefault();
                  await onLogout();
                }}
                className="flex w-full items-center"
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
