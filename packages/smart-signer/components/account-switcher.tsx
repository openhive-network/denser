import { useCallback } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@ui/components/dropdown-menu';
import { Icons } from '@ui/components/icons';
import { toast } from '@ui/components/hooks/use-toast';
import { User } from '@smart-signer/types/common';
import { QUERY_KEY } from '@smart-signer/lib/query-keys';
import { useAccounts } from '@smart-signer/lib/auth/use-accounts';
import { useSwitchAccount } from '@smart-signer/lib/auth/use-switch-account';
import { useRemoveAccount } from '@smart-signer/lib/auth/use-remove-account';
import { useLeaveSavedKeys } from '@smart-signer/lib/auth/use-leave-saved-keys';
import type { TFunction } from 'i18next';
import AccountSwitcherItem from './account-switcher-item';

interface AccountSwitcherProps {
  user: User;
  onAddAccount: () => void;
  /** Called with the new current user after a switch, e.g. to show its page */
  onSwitched?: (user: User) => void;
  /** The app's translation function; the texts are under `navigation.user_menu` in its default namespace. */
  t: TFunction;
}

/** User menu section listing the other signed-in accounts to switch to, and a way to add one. */
const AccountSwitcher = ({ user, onAddAccount, onSwitched, t }: AccountSwitcherProps) => {
  const accounts = useAccounts();
  const { mutate: mutateSwitch } = useSwitchAccount({
    onSuccess: onSwitched,
    onError: (username) =>
      toast({
        title: t('navigation.user_menu.switch_account_failed', { username }),
        variant: 'destructive'
      })
  });
  const { mutate: mutateRemove } = useRemoveAccount({
    onError: (account) =>
      toast({
        title: t('navigation.user_menu.remove_account_failed', { username: account.username }),
        variant: 'destructive'
      })
  });
  const otherAccounts = accounts.filter((account) => account.username !== user.username);
  // Closing the menu unmounts this component, and its own mutations start idle when it reopens: the
  // query client still knows of the switch or removal under way
  const isPending = useIsMutating({ mutationKey: [QUERY_KEY.accounts] }) > 0;

  const handleSwitch = useCallback((account: User) => mutateSwitch({ username: account.username }), [mutateSwitch]);

  const leaveSavedKeys = useLeaveSavedKeys();
  // Removing an account forgets the keys saved for it, so the user settles them first
  const handleRemove = useCallback(
    (account: User) => {
      void leaveSavedKeys([account.username], 'removeAccount').then((goOn) => {
        if (goOn) mutateRemove({ account });
      });
    },
    [leaveSavedKeys, mutateRemove]
  );

  return (
    <>
      <DropdownMenuSeparator />
      {otherAccounts.length > 0 ? (
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {t('navigation.user_menu.switch_account')}
        </DropdownMenuLabel>
      ) : null}
      {otherAccounts.map((account) => (
        <AccountSwitcherItem
          key={account.username}
          account={account}
          disabled={isPending}
          onSwitch={handleSwitch}
          onRemove={handleRemove}
          t={t}
        />
      ))}
      <DropdownMenuItem className="cursor-pointer" onSelect={onAddAccount} data-testid="account-switcher-add">
        <Icons.userPlus className="mr-2" />
        <span className="w-full">{t('navigation.user_menu.add_account')}</span>
      </DropdownMenuItem>
    </>
  );
};

export default AccountSwitcher;
