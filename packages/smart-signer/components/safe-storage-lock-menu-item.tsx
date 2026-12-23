/* The account menu's line on a safe-storage session's lock: "Locks after N idle" or "Keys locked", with the full explanation in its tooltip */
import { FC, MouseEvent, useState } from 'react';
import { DropdownMenuItem } from '@ui/components/dropdown-menu';
import { Icons } from '@ui/components/icons';
import { Skeleton } from '@ui/components/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipTrigger
} from '@ui/components/tooltip';
import { useSessionTime } from '@ui/hooks/use-session-time';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { useSafeStorageLockState } from '@smart-signer/lib/auth/use-safe-storage-lock';
import { useShownActiveCheck } from '@smart-signer/lib/auth/use-active-check-setting';
import { formatSessionTime, sessionTimeCaption } from '@smart-signer/lib/session-time-text';
import { LoginType, type User } from '@smart-signer/types/common';

const COLLISION_PADDING_PX = 8;

/**
 * Nothing for another sign-in method. Until the worker answers, a placeholder of the line's height:
 * the keys may be locked, so the idle time alone would tell them unlocked, and the text arriving
 * must move no item below it.
 *
 * The line is a menu item, so the arrow keys reach it and focusing it opens the tooltip; hover opens
 * it too, and a click, a tap or Enter opens it and keeps the menu open.
 */
const SafeStorageLockMenuItem: FC<{ user: User }> = ({ user }) => {
  const { t, i18n, ready } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const lockState = useSafeStorageLockState(user);
  const isSafeStorage = user.loginType === LoginType.hbauth;
  const activeCheck = useShownActiveCheck(isSafeStorage ? user.username : undefined);
  const sessionTime = useSessionTime();
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);

  // Radix closes a tooltip on a click of its trigger and a menu on a click of its item; preventing the default keeps both open
  const openOnClick = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsTooltipOpen(true);
  };

  if (!isSafeStorage) return null;
  if (lockState === 'unknown' || !ready) {
    return (
      <div className="px-2 py-1.5">
        <Skeleton className="h-4 w-36" aria-busy="true" data-testid="safe-storage-lock-line-pending" />
      </div>
    );
  }
  const locked = lockState === 'locked';
  return (
    <TooltipProvider>
      <Tooltip open={isTooltipOpen} onOpenChange={setIsTooltipOpen} disableHoverableContent>
        <TooltipTrigger asChild>
          <DropdownMenuItem
            className="text-muted-foreground flex cursor-pointer items-center gap-1 text-xs"
            onClick={openOnClick}
            data-testid="safe-storage-lock-line"
          >
            {locked ? <Icons.lock className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
            <span data-testid="safe-storage-lock-line-text">
              {locked
                ? t('session_time.locked')
                : t('session_time.locks_after', { duration: formatSessionTime(t, sessionTime) })}
            </span>
          </DropdownMenuItem>
        </TooltipTrigger>
        {/* Out of the menu, which scrolls and would clip it. Without an animation once closed it unmounts at
            once, and the next Escape closes the menu rather than a tooltip still animating out. */}
        <TooltipPortal>
          <TooltipContent
            side="bottom"
            collisionPadding={COLLISION_PADDING_PX}
            className="flex max-w-[min(20rem,var(--radix-tooltip-content-available-width,20rem))] flex-col gap-1 data-[state=closed]:animate-none"
            data-testid="safe-storage-lock-line-tooltip"
          >
            {locked ? <p>{t('session_time.locked_note')}</p> : null}
            <p>{sessionTimeCaption(t, sessionTime, i18n.language, activeCheck)}</p>
          </TooltipContent>
        </TooltipPortal>
      </Tooltip>
    </TooltipProvider>
  );
};

export default SafeStorageLockMenuItem;
