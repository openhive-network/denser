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
 * How many levels of `account_auths` hived follows (`HIVE_MAX_SIG_CHECK_DEPTH`): the accounts an authority
 * lists, and the accounts their granted authorities list, whose own `account_auths` count for nothing.
 */
export const GRANT_DEPTH = 2;

/**
 * Whether `keys` meet `authority` of `role`, `depth` grants away from the required one: its own keys'
 * weights, plus, short of GRANT_DEPTH, the weight of each account it lists whose granted authority
 * (`grantedRole`) the keys meet in turn. A listed account missing from `accounts` adds no weight.
 */
function meets(
  authority: ApiAuthority,
  role: KeyRole,
  accounts: ReadonlyMap<string, AccountAuthorities>,
  keys: ReadonlySet<string>,
  depth = 0
): boolean {
  const granted =
    depth < GRANT_DEPTH
      ? authority.account_auths.reduce((sum, { 0: name, 1: weight }) => {
          const holder = accounts.get(name)?.[grantedRole(role)];
          return holder && meets(holder, grantedRole(role), accounts, keys, depth + 1) ? sum + weight : sum;
        }, 0)
      : 0;
  return keyWeight(authority, keys) + granted >= authority.weight_threshold;
}

/** Whether the chain may take `authority` through more than this check reads: its own keys cannot meet it alone. */
function isLeftToBroadcast(authority: ApiAuthority) {
  const ownKeys = new Set(authority.key_auths.map(({ 0: key }) => key));
  return keyWeight(authority, ownKeys) < authority.weight_threshold;
}

/**
 * The accounts listed in `account_auths` of the authorities that can meet `required`, and of the granted
 * authorities of those read, down to GRANT_DEPTH: those not in `accounts` yet, to read before checking.
 * Each read of them brings the next level, so GRANT_DEPTH rounds read every account the check weighs.
 */
export function grantedAccountsOf(
  required: readonly RequiredAuthority[],
  accounts: ReadonlyMap<string, AccountAuthorities>
): string[] {
  const unread = new Set<string>();
  const follow = (authority: ApiAuthority | undefined, role: KeyRole, depth: number) => {
    if (!authority || depth >= GRANT_DEPTH) return;
    for (const { 0: name } of authority.account_auths) {
      const holder = accounts.get(name);
      if (holder) follow(holder[grantedRole(role)], grantedRole(role), depth + 1);
      else unread.add(name);
    }
  };
  for (const { account, role } of required) {
    for (const signingRole of SIGNING_ROLES[role]) follow(accounts.get(account)?.[signingRole], signingRole, 0);
  }
  return [...unread];
}

/**
 * The first of the `required` authorities that `signingKeys`, the public keys of a transaction's
 * signatures, cannot meet, as the keys and weights in `accounts` tell: those of the required accounts and
 * of the accounts their authorities list, GRANT_DEPTH deep (`grantedAccountsOf`). Null when the keys meet
 * every one. An authority the account's own keys cannot meet alone is not judged here: the chain decides
 * when the transaction is broadcast. One they can meet is met by the signing keys, either among its own
 * or through an account it lists that `accounts` holds, or refused: a listed account missing from
 * `accounts` is one the chain does not have.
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
    if (isLeftToBroadcast(authorities[role])) continue;
    return { kind: 'missing_authority', account, role };
  }
  return null;
}
