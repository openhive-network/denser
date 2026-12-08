/**
 * Shown when a master password change would carry more than the new password's keys into the owner, active or
 * posting authority. The wallet knows those entries only from the API node's answer and cannot check them, so
 * nothing is signed.
 */
export const PASSWORD_CHANGE_REFUSED =
  'This account has more than its master password keys in its owner, active or posting authority (another key, an account or a threshold other than 1). Change its keys on the Authorities page instead.';
