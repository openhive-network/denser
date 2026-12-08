import type { LockoutRisk, RoleAuthority, WeightedAuth } from './authority-checks.ts';

/** The roles an account added to can act for the account's funds or keys */
const CONTROLLING_LEVELS: readonly string[] = ['owner', 'active'];

/** A role the change alters, as it will be signed */
export interface RoleChange {
  level: string;
  threshold: number;
  keys: readonly WeightedAuth[];
  accounts: readonly WeightedAuth[];
  /** The accounts the change adds to an owner or active role */
  grantedAccounts: string[];
}

/** What the user confirms before an authority change is signed */
export interface AuthorityConfirmation {
  roles: RoleChange[];
  /** The new memo key, when the change replaces it */
  memoKey?: string;
  risks: LockoutRisk[];
  /** The change raises the owner threshold or adds an account to the owner or active role */
  needsAcknowledgement: boolean;
}

const sameAuths = (before: readonly WeightedAuth[], after: readonly WeightedAuth[]) =>
  before.length === after.length &&
  after.every(({ keyOrAccount, thresholdWeight }) =>
    before.some((auth) => auth.keyOrAccount === keyOrAccount && auth.thresholdWeight === thresholdWeight)
  );

const sameRole = (before: RoleAuthority, after: RoleAuthority) =>
  Object.is(before.weight_threshold, after.weight_threshold) &&
  sameAuths(before.key_auths, after.key_auths) &&
  sameAuths(before.account_auths, after.account_auths);

/** The roles of `after` that differ from the same role of `before`, each in full as it will be signed. */
export function roleChanges(before: readonly RoleAuthority[], after: readonly RoleAuthority[]): RoleChange[] {
  return after.flatMap((role) => {
    const previous = before.find(({ level }) => level === role.level);
    if (previous && sameRole(previous, role)) return [];
    const held = new Set(previous?.account_auths.map(({ keyOrAccount }) => keyOrAccount));
    const grantedAccounts = CONTROLLING_LEVELS.includes(role.level)
      ? role.account_auths.map(({ keyOrAccount }) => keyOrAccount).filter((account) => !held.has(account))
      : [];
    return [
      {
        level: role.level,
        threshold: role.weight_threshold,
        keys: role.key_auths,
        accounts: role.account_auths,
        grantedAccounts
      }
    ];
  });
}

/**
 * The confirmation of a change: the roles and memo key it alters and its lockout risks. Raising the
 * owner threshold, or adding an account to the owner or active role, takes an explicit
 * acknowledgement; lowering a threshold does not, as it cannot lock the user out.
 */
export function authorityConfirmation({
  before,
  after,
  memoBefore,
  memoAfter,
  risks
}: {
  before: readonly RoleAuthority[];
  after: readonly RoleAuthority[];
  memoBefore?: string;
  memoAfter?: string;
  risks: LockoutRisk[];
}): AuthorityConfirmation {
  const roles = roleChanges(before, after);
  return {
    roles,
    memoKey: memoAfter !== memoBefore ? memoAfter : undefined,
    risks,
    needsAcknowledgement:
      risks.includes('owner_threshold') || roles.some(({ grantedAccounts }) => grantedAccounts.length > 0)
  };
}
