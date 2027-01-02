'use client';

import { useCallback, useEffect, useState } from 'react';
import { getLogger } from '@hive/ui/lib/logging';
import { findAccount, sessionAccounts } from '@smart-signer/lib/auth/accounts';
import { isKeyProtectionSnoozed, snoozeKeyProtection } from '@smart-signer/lib/auth/key-protection-reminder';
import { getAccounts, getUser } from '@smart-signer/lib/auth/user-localstore';
import {
  adoptCondenserLogin,
  keptCondenserLogin,
  removeCondenserLoginOf,
  storeCondenserLogin,
  type CondenserLoginData
} from '@smart-signer/lib/signer/credential-storage';
import { chooseCondenserLoginType, type CondenserLoginType } from './condenser-login-type';
import { takeOverCondenserLogin, type CondenserMigrationProfile } from './condenser-migration';

const logger = getLogger('app');

/** A login kept from Condenser, which its user is asked to sign in with. */
export interface CondenserLoginOffer {
  login: CondenserLoginData;
  loginType: CondenserLoginType;
}

/** Keeps Condenser's `login` for the offer when there is a way to sign in with it here. */
function keepLogin(login: CondenserLoginData): void {
  if (chooseCondenserLoginType(login)) storeCondenserLogin(window.localStorage, login);
}

function isSignedIn(username: string): boolean {
  const user = getUser();
  return user.isLoggedIn && !!findAccount(sessionAccounts(getAccounts(), user), username);
}

/**
 * Whether the login of `username` kept from Condenser still waits for their answer: not once they signed in,
 * this way or another, nor once another account's login took its place
 */
export function isCondenserLoginWaiting(username: string): boolean {
  return keptCondenserLogin(window.localStorage)?.username === username && !isSignedIn(username);
}

/** The offer to make on this page load, signing in as `chooseCondenserLoginType` picks; none for a day after "Not now" */
function findOffer(): CondenserLoginOffer | null {
  const login = keptCondenserLogin(window.localStorage);
  if (!login) return null;
  if (isSignedIn(login.username)) {
    // Signed in another way: the session signs with the key, and `useKeyProtection` asks about it
    adoptCondenserLogin(window.localStorage, login.username);
    return null;
  }
  if (isKeyProtectionSnoozed(login.username)) return null;
  const loginType = chooseCondenserLoginType(login);
  return loginType && { login, loginType };
}

/**
 * Takes over Condenser's settings, data and saved login on mount (`takeOverCondenserLogin`), as
 * `profile` says, and offers the user to sign in with that login, on every page load until they did, put
 * it off or had its key forgotten. Nothing is signed here.
 *
 * @returns the offer, null when there is none; `closeOffer` closes it on this page; `putOffOffer` is
 *   "Not now": the offer is made again after a day, or not again when it holds no key its user could lose
 */
export function useCondenserMigration(profile: CondenserMigrationProfile): {
  offer: CondenserLoginOffer | null;
  closeOffer: () => void;
  putOffOffer: () => void;
} {
  const [offer, setOffer] = useState<CondenserLoginOffer | null>(null);
  const login = offer?.login;
  const closeOffer = useCallback(() => setOffer(null), []);
  const putOffOffer = useCallback(() => {
    if (login?.postingWif) snoozeKeyProtection(login.username);
    else if (login) removeCondenserLoginOf(window.localStorage, login.username);
    setOffer(null);
  }, [login]);

  useEffect(() => {
    try {
      takeOverCondenserLogin(profile, keepLogin);
      setOffer(findOffer());
    } catch (error) {
      logger.error(error, '%s failed', profile.logLabel);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!login) return;
    // Answered in another tab. Without the reminder's `isKeyProtectionSnoozed`, which writes to the
    // storage: two tabs would answer each other's events for ever
    const closeOnceAnswered = () => {
      if (!isCondenserLoginWaiting(login.username)) setOffer(null);
    };
    window.addEventListener('storage', closeOnceAnswered);
    return () => window.removeEventListener('storage', closeOnceAnswered);
  }, [login]);

  return { offer, closeOffer, putOffOffer };
}
