import type { PostLoginSchema } from '@smart-signer/lib/auth/utils';
import { getChain } from '@transaction/lib/chain';
import { signatureKeysOf } from '@smart-signer/lib/signer/verify-authority';
import { getAccount } from '@transaction/lib/hive-api';
import { areOwnKeys, findKeyRole, type AccountAuthorities } from '@smart-signer/lib/validators/key-role';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('app');

/** The `txJSON` of a login that signs the challenge message in place of a transaction, as HiveAuth's does */
const NO_TRANSACTION = 'null';

export interface LoginKeys {
  /** Whether the login transaction was signed with the account's own keys only */
  strict: boolean;
  /** The account's own public key that signed the login transaction, when one did */
  signInPublicKey?: string;
  /** Every public key that signed the login transaction, the account's own or not; none when they cannot be read */
  signingKeys: string[];
  /** The login transaction with its signatures in binary form, hex; none when it cannot be read */
  signedTransaction?: string;
}

/**
 * What the keys signing the login transaction tell of `username`'s session: whether they are its
 * own keys only, not the key of an account its authority is granted to (`strict`), and which of
 * its own keys signed. Not strict and no key when the signing keys or the account's authorities
 * cannot be read, and for a login without a transaction.
 *
 * @param account the authorities of the account signing in, when the caller has read them already
 */
export async function readLoginKeys(data: PostLoginSchema, account?: AccountAuthorities): Promise<LoginKeys> {
  if (data.txJSON === NO_TRANSACTION) return { strict: false, signingKeys: [] };
  let signedTransaction: string | undefined;
  try {
    const chain = await getChain();
    const tx = chain.createTransactionFromJson(data.txJSON);
    // The signatures cover the same bytes in both packs: a custom_json holds no amount
    signedTransaction = tx.toBinaryForm();
    const signingKeys = signatureKeysOf(tx, data.pack);
    const authorities = account ?? (await getAccount(data.username));
    if (!authorities) return { strict: false, signingKeys, signedTransaction };
    return {
      strict: areOwnKeys(authorities, signingKeys),
      signInPublicKey: signingKeys.find((key) => findKeyRole(authorities, key) !== null),
      signingKeys,
      signedTransaction
    };
  } catch (error) {
    logger.error(error, 'Cannot tell the keys signing the login of %s; the login counts as non-strict', data.username);
    return { strict: false, signingKeys: [], signedTransaction };
  }
}
