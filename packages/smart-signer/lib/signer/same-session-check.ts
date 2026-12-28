import { getSignOutEpoch } from '@hive/common-hiveio-packages/sign-out-epoch';
import { SignedOutError } from '@transaction/lib/signed-out';
import { requireStillSignedInAs } from '@smart-signer/lib/signer/signed-in-check';

/** Throws `SignedOutError` once the session an operation started in is over */
export type SessionCheck = () => void;

/**
 * A check, taken as an operation for `username` starts, that throws `SignedOutError` when `username`
 * is not the stored user, or any tab signed out since, even if `username` signed in again. The
 * sign-out epoch, not `credentialEpoch`: a signer dropping its own credentials, as the Google Drive
 * one does on a refused refresh token, ends no session.
 */
export function sameSessionCheck(username: string): SessionCheck {
  const epoch = getSignOutEpoch();
  return () => {
    requireStillSignedInAs(username);
    if (getSignOutEpoch() !== epoch) throw new SignedOutError();
  };
}
