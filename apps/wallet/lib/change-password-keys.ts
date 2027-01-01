import type { RoleAuthority } from './authority-checks.ts';

export type ChangedRole = 'owner' | 'active' | 'posting';

const CHANGED_ROLES: readonly ChangedRole[] = ['owner', 'active', 'posting'];

/** A key or account of a `database_api.find_accounts` authority, with its weight */
interface ChainAuth {
  0: string;
  1: number;
}

/** An authority as `database_api.find_accounts` returns it */
interface ChainAuthority {
  weight_threshold: number;
  account_auths: readonly ChainAuth[];
  key_auths: readonly ChainAuth[];
}

/** The owner, active and posting authorities of a chain account, as `currentPublicKeys` reads them. */
export function roleAuthoritiesOf(account: Record<ChangedRole, ChainAuthority>): RoleAuthority[] {
  const auths = (entries: readonly ChainAuth[]) =>
    entries.map((entry) => ({ keyOrAccount: entry[0], thresholdWeight: entry[1] }));
  return CHANGED_ROLES.map((level) => ({
    level,
    key_auths: auths(account[level].key_auths),
    account_auths: auths(account[level].account_auths),
    weight_threshold: account[level].weight_threshold
  }));
}

/** The accounts (apps) allowed to post for a chain account, which a password change that replaces its posting key drops */
export function postingAccountsOf(account: Record<'posting', ChainAuthority>): string[] {
  return account.posting.account_auths.map((entry) => entry[0]);
}

/** The key computations of wax a password change needs */
export interface KeyDerivation {
  /** Throws when `wif` is not a private key */
  publicKeyOf: (wif: string) => string;
  keyFromPassword: (
    username: string,
    role: ChangedRole | 'memo',
    password: string
  ) => { wifPrivateKey: string; associatedPublicKey: string };
}

export type CredentialErrorCode = 'wrong_password' | 'not_owner_key' | 'role_not_single_key';

/** The current credential does not prove the account's keys; `role` names the role that failed */
export class CredentialError extends Error {
  readonly code: CredentialErrorCode;
  readonly role: ChangedRole;

  constructor(code: CredentialErrorCode, role: ChangedRole) {
    super(`Current credential refused (${code}) for the ${role} role`);
    this.name = 'CredentialError';
    this.code = code;
    this.role = role;
  }
}

/** A current credential is the account's owner private key when it reads as a private key at all. */
export function credentialKind(credential: string, derivation: Pick<KeyDerivation, 'publicKeyOf'>) {
  try {
    derivation.publicKeyOf(credential);
    return 'owner_key';
  } catch {
    return 'master_password';
  }
}

/**
 * The owner private key of `username` that `credential` is, or derives as the master password: it signs the change.
 * Without the white space around a private key, which wax reads over and the signer does not.
 */
export function ownerKeyOf(username: string, credential: string, derivation: KeyDerivation): string {
  return credentialKind(credential, derivation) === 'owner_key'
    ? credential.trim()
    : derivation.keyFromPassword(username, 'owner', credential).wifPrivateKey;
}

function roleKeys(authorities: readonly RoleAuthority[], role: ChangedRole): string[] {
  return authorities.find(({ level }) => level === role)?.key_auths.map(({ keyOrAccount }) => keyOrAccount) ?? [];
}

/**
 * The public keys of the owner, active and posting roles a password change replaces. `credential`, the
 * master password or the owner private key, has to prove the owner key only, which may replace the active
 * and posting keys whatever they are: the ones the master password derives, or else the only key of the role.
 *
 * @throws {CredentialError} `wrong_password` when the master password derives another owner key,
 *   `not_owner_key` when the private key is not the owner role's. When the active or posting role holds
 *   other than one key, so which one to replace is unknown: `role_not_single_key` for the owner private key,
 *   `wrong_password` for a master password that derives none of them
 */
export function currentPublicKeys(
  username: string,
  credential: string,
  authorities: readonly RoleAuthority[],
  derivation: KeyDerivation
): Record<ChangedRole, string> {
  const isPassword = credentialKind(credential, derivation) === 'master_password';
  const derivedKey = (role: ChangedRole) => derivation.keyFromPassword(username, role, credential).associatedPublicKey;

  const owner = isPassword ? derivedKey('owner') : derivation.publicKeyOf(credential);
  if (!roleKeys(authorities, 'owner').includes(owner)) {
    throw new CredentialError(isPassword ? 'wrong_password' : 'not_owner_key', 'owner');
  }

  const currentKey = (role: ChangedRole) => {
    const keys = roleKeys(authorities, role);
    if (isPassword && keys.includes(derivedKey(role))) return derivedKey(role);
    if (keys.length !== 1) throw new CredentialError(isPassword ? 'wrong_password' : 'role_not_single_key', role);
    return keys[0];
  };
  return { owner, active: currentKey('active'), posting: currentKey('posting') };
}

type KeyReplacement = { old: string; new: string };

export interface PasswordChange {
  account: string;
  /** The posting key is left out when it is kept */
  keys: Record<'owner' | 'active', KeyReplacement> & { posting?: KeyReplacement };
  /** The new private keys, of the roles `keys` replaces */
  wifs: Partial<Record<ChangedRole, string>>;
  /** The new public memo key */
  memoKey: string;
}

/**
 * The key replacements of a change of `username`'s master password to `newPassword`: every role's
 * current key for the one `newPassword` derives, but the posting key's when `keepPosting`, and the memo
 * key `newPassword` derives.
 */
export function passwordChange(
  username: string,
  current: Record<ChangedRole, string>,
  newPassword: string,
  derivation: KeyDerivation,
  keepPosting: boolean
): PasswordChange {
  const roles = CHANGED_ROLES.filter((role) => !(role === 'posting' && keepPosting));
  const next = Object.fromEntries(roles.map((role) => [role, derivation.keyFromPassword(username, role, newPassword)]));
  const replacement = (role: ChangedRole) => ({ old: current[role], new: next[role].associatedPublicKey });
  return {
    account: username,
    keys: {
      owner: replacement('owner'),
      active: replacement('active'),
      ...(next.posting ? { posting: replacement('posting') } : {})
    },
    wifs: Object.fromEntries(roles.map((role) => [role, next[role].wifPrivateKey])),
    memoKey: derivation.keyFromPassword(username, 'memo', newPassword).associatedPublicKey
  };
}
