import { cache } from 'react';
import { cookies } from 'next/headers';
import { getIronSession } from 'iron-session';
import { sessionOptions } from '@smart-signer/lib/session';
import type { IronSessionData } from '@smart-signer/types/common';
import { getVerifiedEffectiveObserver, NO_OWN_LISTS_COOKIE } from '@transaction/lib/observer-lists';
import { DEFAULT_OBSERVER } from './utils';
import { getLogger } from '@ui/lib/logging';
import { readServerHasOwnLists } from './own-lists-cache';

const logger = getLogger('app');

/**
 * Returns the observer username for SSR personalization.
 * This is an untrusted display hint — not an authentication check.
 *
 * Check order:
 * 1. observer cookie (lightweight, client-set on login)
 * 2. iron-session fallback (edge case: observer cookie missing but authenticated)
 * 3. DEFAULT_OBSERVER ('hive.blog')
 *
 * Wrapped with React.cache() to deduplicate across RSC calls within a request.
 */
export const getObserver = cache(async (): Promise<string> => {
  const cookieStore = await cookies();

  // Primary: observer cookie (lightweight, client-set)
  const observerCookie = cookieStore.get('observer');
  if (observerCookie?.value) {
    const observer = observerCookie.value;
    if (/^[a-z0-9.-]{1,16}$/.test(observer)) {
      return observer;
    }
  }

  // Fallback: iron-session (edge case — observer cookie missing but user authenticated)
  try {
    const session = await getIronSession<IronSessionData>(cookieStore, sessionOptions);
    if (session.user?.username) {
      return session.user.username;
    }
  } catch (error) {
    logger.error(error, 'Error reading iron-session in getObserver:');
  }

  return DEFAULT_OBSERVER;
});

/**
 * The observer of feed, post, discussion and search reads: the default observer when the
 * signed-in account has no mute or blacklist lists of its own, else the same value as
 * `getObserver()`. The cookie the client sets only makes the server check the lists through its
 * own nodes (cached per account); the server's answer decides.
 */
export const getEffectiveObserverFromCookies = cache(async (): Promise<string> => {
  const observer = await getObserver();
  if (observer === DEFAULT_OBSERVER) return observer;
  const cookieStore = await cookies();
  const hintsNoOwnLists = cookieStore.get(NO_OWN_LISTS_COOKIE)?.value === observer;
  return getVerifiedEffectiveObserver(observer, hintsNoOwnLists, readServerHasOwnLists);
});

// Backward-compatible alias — will be removed after all call sites update
export const getObserverFromCookies = getObserver;
