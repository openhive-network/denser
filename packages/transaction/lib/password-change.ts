export type PasswordChangeRole = 'owner' | 'active' | 'posting';

/** What, besides the new key, a role would still hold after a password change */
export type PasswordChangeRefusalReason = 'threshold' | 'account' | 'other_key';

/** An authority as wax's `AccountAuthorityUpdateOperation` role holds it */
export interface RoleAuthorityValue {
  weight_threshold: number;
  account_auths: Readonly<Record<string, number>>;
  key_auths: Readonly<Record<string, number>>;
}

/**
 * Thrown before signing a password change that would carry more than the new password's key into
 * the owner, active or posting authority. Those entries come only from the API node's answer, which
 * the wallet cannot check, so nothing is signed.
 */
export class PasswordChangeRefusedError extends Error {
  readonly role: PasswordChangeRole;
  readonly reason: PasswordChangeRefusalReason;

  constructor(role: PasswordChangeRole, reason: PasswordChangeRefusalReason) {
    super(`Password change refused: the ${role} authority would keep ${reason.replace('_', ' ')} entries`);
    this.name = 'PasswordChangeRefusedError';
    this.role = role;
    this.reason = reason;
  }
}

/**
 * Why `authority`, once a password change replaced its key, holds other than exactly `newKey` with
 * weight 1 under a threshold of 1, or null when it holds just that.
 */
export function passwordChangeRefusal(authority: RoleAuthorityValue, newKey: string): PasswordChangeRefusalReason | null {
  if (authority.weight_threshold !== 1) return 'threshold';
  if (Object.keys(authority.account_auths).length > 0) return 'account';
  const keys = Object.keys(authority.key_auths);
  if (keys.length !== 1 || authority.key_auths[newKey] !== 1) return 'other_key';
  return null;
}
