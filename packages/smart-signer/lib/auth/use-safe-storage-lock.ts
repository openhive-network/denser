'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  SAFE_STORAGE_LOCK_POLL_MS,
  getUnlockedSafeStorageUsers,
  subscribeSafeStorageLock
} from '@hive/common-hiveio-packages/safe-storage-lock';
import { toast } from '@ui/components/hooks/use-toast';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { LoginType, type User } from '@smart-signer/types/common';

/** `unknown` while this page has not started the safe-storage worker, i.e. has not signed with it */
export type SafeStorageLockState = 'unknown' | 'locked' | 'unlocked';

const subscribeNothing = () => () => {};
const getServerSnapshot = () => undefined;

/** Loaded on use: the account menu brings this file to every page, and only a safe-storage session asks */
async function getRunningWorkersUnlockedUsers(): Promise<ReadonlySet<string> | undefined> {
  const runningLock = await import('@hive/common-hiveio-packages/safe-storage-running-lock');
  return runningLock.getRunningWorkersUnlockedUsers();
}

const isSafeStorageUser = (user: User): boolean => user.isLoggedIn && user.loginType === LoginType.hbauth;

/** Whether the safe-storage keys of `user` are locked in this page's worker; `unknown` for another sign-in method. */
export function useSafeStorageLockState(user: User): SafeStorageLockState {
  const unlocked = useSyncExternalStore(
    isSafeStorageUser(user) ? subscribeSafeStorageLock : subscribeNothing,
    getUnlockedSafeStorageUsers,
    getServerSnapshot
  );
  if (!isSafeStorageUser(user) || !unlocked) return 'unknown';
  return unlocked.has(user.username) ? 'unlocked' : 'locked';
}

/**
 * The accounts this app's running workers were last recorded holding unlocked, asked every
 * SAFE_STORAGE_LOCK_POLL_MS while `enabled`; undefined while that is unknown.
 */
function useRunningWorkersUnlockedUsers(enabled: boolean): ReadonlySet<string> | undefined {
  const [unlocked, setUnlocked] = useState<ReadonlySet<string> | undefined>(undefined);
  useEffect(() => {
    setUnlocked(undefined);
    if (!enabled) return;
    let active = true;
    const ask = () =>
      getRunningWorkersUnlockedUsers().then(
        (users) => active && setUnlocked(users),
        // The module did not load or the locks could not be read: the lock stays untold until the next poll
        () => active && setUnlocked(undefined)
      );
    void ask();
    const timer = setInterval(() => void ask(), SAFE_STORAGE_LOCK_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [enabled]);
  return unlocked;
}

/**
 * Whether the safe-storage keys of `user` are locked, told also on a page that started no worker:
 * from this page's worker once it answers (see `useSafeStorageLockState`), until then from the
 * workers other pages hold, locked when none does. False while it cannot be told, and for another
 * sign-in method: unlocked keys are never told locked.
 */
export function useSafeStorageKeysLocked(user: User): boolean {
  const state = useSafeStorageLockState(user);
  const runningUnlocked = useRunningWorkersUnlockedUsers(isSafeStorageUser(user) && state === 'unknown');
  if (state !== 'unknown') return state === 'locked';
  return runningUnlocked !== undefined && !runningUnlocked.has(user.username);
}

/**
 * Shows a notice when the safe-storage keys of `user` lock while signed in, as after the idle time:
 * otherwise only the next signature, asking for the password, would tell.
 */
export function useSafeStorageLockNotice(user: User): void {
  // Mounted with the account menu, before anything else may need this namespace: don't suspend
  const { t } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  const state = useSafeStorageLockState(user);
  const previous = useRef<{ username: string; state: SafeStorageLockState } | null>(null);

  useEffect(() => {
    const last = previous.current;
    previous.current = { username: user.username, state };
    if (last?.username !== user.username || last.state !== 'unlocked' || state !== 'locked') return;
    toast({
      title: t('session_time.locked'),
      description: t('session_time.locked_notice'),
      // Locking happens while the user is away: a timed toast would be gone when they return
      duration: Infinity
    });
  }, [state, t, user.username]);
}
