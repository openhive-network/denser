import type { ApiAuthority } from '@hiveio/wax';
import type { AccountAuthorities, KeyRole } from '@smart-signer/lib/validators/key-role';

/** An account whose authority of `role` a transaction requires. */
export interface RequiredAuthority {
  account: string;
  role: KeyRole;
}

/** Why the keys signing a transaction cannot meet an authority it requires. */
export type AuthorityShortfall =
  /** The chain has no such account */
  | { kind: 'unknown_account'; account: string }
  /** The signing keys' weights in the account's authorities of `role` fall short of its threshold */
  | { kind: 'missing_authority'; account: string; role: KeyRole };

/**
 * The account's authorities whose keys sign as its `role` one: hived takes the owner authority for the
 * active one, but neither for the posting one (`tx_missing_posting_auth`, see `isKeyOfOtherRole`).
 */
const SIGNING_ROLES: Record<KeyRole, readonly KeyRole[]> = {
  owner: ['owner'],
  active: ['active', 'owner'],
  posting: ['posting']
};

function keyWeight(authority: ApiAuthority, publicKeys: ReadonlySet<string>): number {
  return authority.key_auths.reduce((sum, { 0: key, 1: weight }) => (publicKeys.has(key) ? sum + weight : sum), 0);
}

/**
 * The authority of an account listed in `account_auths` of a `role` authority that hived checks: its
 * posting one for posting, its active one for active and owner.
 */
function grantedRole(role: KeyRole): KeyRole {
  return role === 'posting' ? 'posting' : 'active';
}

/**
 * Whether `keys` meet `authority` of `role`: its own keys' weights, plus the weight of each account it
 * lists whose granted authority (`grantedRole`) the keys meet by that account's keys.
 */
function meets(
  authority: ApiAuthority,
  role: KeyRole,
  accounts: ReadonlyMap<string, AccountAuthorities>,
  keys: ReadonlySet<string>
): boolean {
  const granted = authority.account_auths.reduce((sum, { 0: name, 1: weight }) => {
    const holder = accounts.get(name)?.[grantedRole(role)];
    return holder && keyWeight(holder, keys) >= holder.weight_threshold ? sum + weight : sum;
  }, 0);
  return keyWeight(authority, keys) + granted >= authority.weight_threshold;
}

/**
 * Whether the chain may take `authority` of `role` through more than this check reads: its own keys cannot
 * meet it alone, or an account it lists was not read or lists accounts of its own (a second level).
 */
function isLeftToBroadcast(authority: ApiAuthority, role: KeyRole, accounts: ReadonlyMap<string, AccountAuthorities>) {
  const ownKeys = new Set(authority.key_auths.map(({ 0: key }) => key));
  if (keyWeight(authority, ownKeys) < authority.weight_threshold) return true;
  return authority.account_auths.some(({ 0: name }) => {
    const holder = accounts.get(name)?.[grantedRole(role)];
    return !holder || holder.account_auths.length > 0;
  });
}

/** The accounts listed in `account_auths` of the authorities that can meet `required`: to read before checking. */
export function grantedAccountsOf(
  required: readonly RequiredAuthority[],
  accounts: ReadonlyMap<string, AccountAuthorities>
): string[] {
  const names = required.flatMap(({ account, role }) =>
    SIGNING_ROLES[role].flatMap((signingRole) =>
      (accounts.get(account)?.[signingRole].account_auths ?? []).map(({ 0: name }) => name)
    )
  );
  return [...new Set(names)].filter((name) => !accounts.has(name));
}

/**
 * The first of the `required` authorities that `signingKeys`, the public keys of a transaction's
 * signatures, cannot meet, as the keys and weights in `accounts` tell: those of the required accounts and
 * of the accounts their authorities list (`grantedAccountsOf`). Null when the keys meet every one. An
 * authority the account's own keys cannot meet alone, or that this check cannot follow to the end (an
 * account listed is missing from `accounts` or lists accounts itself), is not judged here: the chain
 * decides when the transaction is broadcast.
 */
export function findAuthorityShortfall(
  required: readonly RequiredAuthority[],
  accounts: ReadonlyMap<string, AccountAuthorities>,
  signingKeys: readonly string[]
): AuthorityShortfall | null {
  const keys = new Set(signingKeys);
  for (const { account, role } of required) {
    const authorities = accounts.get(account);
    if (!authorities) return { kind: 'unknown_account', account };
    if (SIGNING_ROLES[role].some((signingRole) => meets(authorities[signingRole], signingRole, accounts, keys))) {
      continue;
    }
    if (isLeftToBroadcast(authorities[role], role, accounts)) continue;
    return { kind: 'missing_authority', account, role };
  }
  return null;
}
