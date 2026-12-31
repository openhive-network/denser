import { unsealData } from 'iron-session';
import { sessionOptions } from '@smart-signer/lib/session';
import type { IronSessionData, User } from '@smart-signer/types/common';

/** The name of the cookie `readSessionUser` opens */
export const SESSION_COOKIE = sessionOptions.cookieName;

/**
 * The signed-in user of the session sealed in `cookie`, the value of `SESSION_COOKIE`; undefined
 * when there is none, or when this server did not seal it or its time is over.
 */
export async function readSessionUser(cookie: string | undefined): Promise<User | undefined> {
  if (!cookie) return undefined;
  try {
    const { user } = await unsealData<IronSessionData>(cookie, { password: sessionOptions.password });
    return user?.isLoggedIn ? user : undefined;
  } catch {
    // Any text the browser sends in the cookie lands here: one that does not open is no session
    return undefined;
  }
}
