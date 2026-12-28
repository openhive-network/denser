import { getUser } from '@smart-signer/lib/auth/user-localstore';
import {
  isSessionMissingAccount,
  signOutBackend,
  switchAccountBackend
} from '@smart-signer/lib/auth/session-requests';
import type { SessionCheck } from '@smart-signer/lib/signer/same-session-check';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('app');

/**
 * Takes back what a late answer made of the server session: ends it when no user is stored, else has
 * it act as the stored user, signed in or switched to meanwhile. A session that does not hold that
 * user is the late answer's own, its cookie having replaced the newer one, and is ended too: it would
 * act as an account the user left.
 */
async function takeBackLateSession(): Promise<void> {
  const { isLoggedIn, username, authenticateOnBackend } = getUser();
  if (isLoggedIn) {
    try {
      await switchAccountBackend({ username, authenticateOnBackend });
      return;
    } catch (error) {
      if (!isSessionMissingAccount(error)) throw error;
    }
  }
  await signOutBackend();
}

/**
 * The answer of `request`, which opens a server session or changes its user. Rejects with
 * `requireSession`'s error, sending nothing, when the session it started in is over already, and,
 * once the late session is taken back, when it ended before the answer. A failure to take it back is
 * logged.
 */
export async function requestInSameSession<T>(requireSession: SessionCheck, request: () => Promise<T>): Promise<T> {
  requireSession();
  let answer: T;
  try {
    answer = await request();
  } catch (error) {
    requireSession();
    throw error;
  }
  try {
    requireSession();
  } catch (sessionOver) {
    await takeBackLateSession().catch((error: unknown) =>
      logger.error(error, 'Failed to take back the server session a late answer opened')
    );
    throw sessionOver;
  }
  return answer;
}
