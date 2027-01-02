import { type ITransaction, TTransactionPackType } from '@hiveio/wax';
import { getLogger } from '@hive/ui/lib/logging';
import { AuthFailureError } from '@smart-signer/lib/auth-failure';
import {
  findAuthorityShortfall,
  GRANT_DEPTH,
  grantedAccountsOf,
  type RequiredAuthority
} from '@smart-signer/lib/signer/signature-authority';
import { findKeyRoles, type AccountAuthorities, type KeyRole } from '@smart-signer/lib/validators/key-role';
import { getReadChain } from '@transaction/lib/chain';

const logger = getLogger('app');

/** The check's refusal of signing keys that fall short of `account`'s authority of `role` */
export class RefusedKeyError extends AuthFailureError {
  readonly account: string;
  readonly role: KeyRole;
  /** Where `account` lists one of the keys: its authorities, its memo key; empty for keys not, or no longer, its own */
  readonly keyRoles: readonly (KeyRole | 'memo')[];

  constructor(message: string, account: string, role: KeyRole, keyRoles: RefusedKeyError['keyRoles']) {
    super(message, 'auth_error.missing_authority');
    this.account = account;
    this.role = role;
    this.keyRoles = keyRoles;
  }
}

/** The public keys of `transaction`'s signatures, made over its serialization in `pack`. */
export function signatureKeysOf(
  transaction: Pick<ITransaction, 'signatureKeys' | 'legacy_signatureKeys'>,
  pack: TTransactionPackType
): string[] {
  return pack === TTransactionPackType.LEGACY ? transaction.legacy_signatureKeys : transaction.signatureKeys;
}

/**
 * The keys that made `transaction`'s signatures; none for a signature no key can be recovered from, which
 * the chain takes for no key either.
 */
function recoverSigningKeys(transaction: ITransaction, pack: TTransactionPackType, signerName: string): string[] {
  try {
    return signatureKeysOf(transaction, pack);
  } catch (error) {
    logger.warn(error, '%s key check: no key can be recovered from the signature', signerName);
    return [];
  }
}

async function readAccounts(names: readonly string[]): Promise<[string, AccountAuthorities & { memo_key: string }][]> {
  if (names.length === 0) return [];
  const { accounts } = await getReadChain().api.database_api.find_accounts({
    accounts: [...names],
    delayed_votes_active: false
  });
  return accounts.map((account) => [account.name, account]);
}

function requiredAuthoritiesOf(transaction: ITransaction): RequiredAuthority[] {
  const { owner, active, posting } = transaction.requiredAuthorities;
  return [
    ...[...owner].map((account) => ({ account, role: 'owner' as const })),
    ...[...active].map((account) => ({ account, role: 'active' as const })),
    ...[...posting].map((account) => ({ account, role: 'posting' as const }))
  ];
}

/**
 * Checks that the keys that signed `transaction`, in the serialization `pack`, meet the authorities its
 * operations require, by the public keys of its signatures and the keys and weights of the accounts' roles
 * and of the accounts those roles list, two levels deep as hived follows them, read through the browser's
 * API node. The signed transaction is sent to no node: it goes out only in its broadcast, once recorded as
 * one that may apply. Only an authority the accounts' own keys cannot meet alone is left to the broadcast
 * to decide (`findAuthorityShortfall`); a failed read is rethrown as is.
 *
 * @param signerName - Name of the signer for logging (e.g. 'Google Drive', 'Keychain')
 * @throws {AuthFailureError} `auth_error.account_not_found` for an account the chain does not have,
 *   `auth_error.missing_authority` for keys the account does not accept for the role: a `RefusedKeyError`
 *   when the keys are known
 */
export async function verifyAuthorityOrThrow(
  transaction: ITransaction,
  pack: TTransactionPackType,
  signerName: string
): Promise<void> {
  const required = requiredAuthoritiesOf(transaction);
  if (required.length === 0) return;
  const signingKeys = recoverSigningKeys(transaction, pack, signerName);
  const accounts = new Map(await readAccounts([...new Set(required.map(({ account }) => account))]));
  for (let depth = 0; depth < GRANT_DEPTH; depth++) {
    const granted = await readAccounts(grantedAccountsOf(required, accounts));
    if (granted.length === 0) break;
    for (const [name, account] of granted) accounts.set(name, account);
  }
  const shortfall = findAuthorityShortfall(required, accounts, signingKeys);
  if (!shortfall) return;
  if (shortfall.kind === 'unknown_account') {
    logger.error('%s key check: account @%s not found', signerName, shortfall.account);
    throw new AuthFailureError('Account not found on the blockchain', 'auth_error.account_not_found');
  }
  const { account, role } = shortfall;
  logger.error('%s key check: the signing key lacks %s authority of @%s', signerName, role, account);
  const message = `The provided key does not have ${role} authority for this account`;
  const authorities = accounts.get(account);
  // No key recovered from the signature: nothing tells whether it is one of the account's
  if (!authorities || signingKeys.length === 0) throw new AuthFailureError(message, 'auth_error.missing_authority');
  const keyRoles: RefusedKeyError['keyRoles'] = [
    ...signingKeys.flatMap((key) => findKeyRoles(authorities, key)),
    ...(signingKeys.includes(authorities.memo_key) ? (['memo'] as const) : [])
  ];
  throw new RefusedKeyError(message, account, role, keyRoles);
}
