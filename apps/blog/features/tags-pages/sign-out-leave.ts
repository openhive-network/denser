'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { useShownPath } from '@/blog/components/hooks/use-shown-path';
import { FOR_YOU_PATH, TRENDING_PATH } from '@/blog/lib/home-page';

let isLeaving = false;
const listeners = new Set<() => void>();

function setLeaving(next: boolean): void {
  if (isLeaving === next) return;
  isLeaving = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const readLeaving = () => isLeaving;
const readNotLeaving = () => false;
const readLeaveTarget = () => (isLeaving ? TRENDING_PATH : undefined);

/** Whether the page has nothing for a signed-out reader: For You, or the feed they chose for `/` */
export function useIsSignedInOnlyPage(): boolean {
  const isHome = usePathname() === '/';
  const shownPath = useShownPath();
  return shownPath === FOR_YOU_PATH || (isHome && shownPath !== TRENDING_PATH);
}

/**
 * Starts a sign-out. On a signed-in-only page (useIsSignedInOnlyPage) the page switches at once
 * to its leaving state (the list skeleton, the selector naming Trending). The returned function,
 * read once the server has ended the session, gives where the sign-out takes the reader: Trending
 * while the leaving state lasts, nowhere once the reader has moved to another page.
 */
export function startSignOutLeave(isSignedInOnlyPage: boolean): () => string | undefined {
  if (isSignedInOnlyPage) setLeaving(true);
  return readLeaveTarget;
}

/**
 * Switches a signed-in-only page to its leaving state for a sign-out this page did not start (another tab's, a
 * desync logout), which takes the reader to Trending by itself (useTrendingOnSignOut)
 */
export function showSignOutLeave(): void {
  setLeaving(true);
}

/** Ends the leaving state, once the page that showed it is gone */
export function endSignOutLeave(): void {
  setLeaving(false);
}

/** Whether a sign-out is taking the reader away from the current page (read outside render) */
export function isLeavingOnSignOut(): boolean {
  return isLeaving;
}

/** Ends the leaving state once the reader is on another page, whatever that page renders */
export function useEndSignOutLeaveOnNavigation(): void {
  const isSignedInOnlyPage = useIsSignedInOnlyPage();
  useEffect(() => {
    if (!isSignedInOnlyPage) endSignOutLeave();
  }, [isSignedInOnlyPage]);
}

/** Re-renders the caller when a sign-out starts or ends taking the reader away */
export function useIsLeavingOnSignOut(): boolean {
  return useSyncExternalStore(subscribe, readLeaving, readNotLeaving);
}
