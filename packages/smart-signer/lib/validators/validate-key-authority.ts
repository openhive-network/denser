import { getChain } from '@hive/common-hiveio-packages';
import { getLogger } from '@ui/lib/logging';
import type { KeyType } from '@smart-signer/types/common';
import { typedPrivateKey } from '@smart-signer/lib/master-password';
import { classifyKeyRefusal, findKeyRoles, type KeyRefusal, type KeyRole } from '@smart-signer/lib/validators/key-role';
import { findKeyRefusalHint, type KeyHint } from '@smart-signer/lib/validators/key-role-hint';

const logger = getLogger('app');

const NOT_MASTER_PASSWORD = 'login_form.zod_error.neither_active_key_nor_master_password';

/** `username`'s account with its authorities; undefined when the chain has none of that name */
async function readAccount(username: string) {
  const hiveChain = await getChain();
  const {
    accounts: [account]
  } = await hiveChain.api.database_api.find_accounts({ accounts: [username], delayed_votes_active: false });
  return account;
}

/**
 * Reads what the chain tells about `wif` offered as `username`'s `keyType` key. The accounts holding
 * the key (`account_by_key_api.get_key_references`), and their authorities, are looked up only for a
 * key that is none of the account's own; a key they tell nobody else holds is `unheld`, which no
 * authority of the account takes.
 */
async function findKeyRefusal(username: string, keyType: KeyType, wif: string): Promise<KeyRefusal | null> {
  const hiveChain = await getChain();
  const publicKey = hiveChain.calculatePublicKey(wif);
  const account = await readAccount(username);
  if (!account) return null;
  if (findKeyRoles(account, publicKey).length > 0) {
    return classifyKeyRefusal(account, publicKey, keyType, []);
  }
  const {
    accounts: [holderNames = []]
  } = await hiveChain.api.account_by_key_api.get_key_references({ keys: [publicKey] });
  const otherHolderNames = holderNames.filter((name) => name !== username);
  if (otherHolderNames.length === 0) return { kind: 'unheld' };
  const { accounts: keyHolders } = await hiveChain.api.database_api.find_accounts({
    accounts: otherHolderNames,
    delayed_votes_active: false
  });
  return classifyKeyRefusal(account, publicKey, keyType, keyHolders);
}

/**
 * Checks `key`, which text typed as `username`'s master password derives (`typedPrivateKey`): null
 * when it is a key of the account's `keyType` authority, else the smart-signer translation key of why
 * the text is refused.
 *
 * The comparison is made here, in the page. Until it holds, no node is asked about the key or sent a
 * signature of it: its public key is enough to test guesses at the text, which may be a password of
 * something else. So the text is also refused while the account cannot be read.
 */
export async function findMasterPasswordRefusal(
  username: string,
  keyType: KeyRole,
  key: string
): Promise<string | null> {
  try {
    const account = await readAccount(username);
    const publicKey = (await getChain()).calculatePublicKey(key);
    return account && findKeyRoles(account, publicKey).includes(keyType) ? null : NOT_MASTER_PASSWORD;
  } catch (error) {
    logger.error(error, 'Cannot read the account a master password was entered for');
    return 'request_error.network';
  }
}

/** Why safe storage would refuse a key: the hint to show, and whether no account holds the key at all */
export interface SafeStorageKeyRefusal {
  hint: KeyHint;
  /**
   * A key of none of the account's authorities that no account holds (the `unheld` refusal), or text
   * that is neither a key nor the master password
   */
  unheld: boolean;
}

/**
 * Checks, before anything is signed or stored, that `typed`, a valid WIF key or, where it is taken as
 * well, the account's master password (`findMasterPasswordRefusal`), can sign as `username`'s
 * `keyType` key, refusing what safe storage's own verification, or the chain's, would. The
 * account's own key of another role, and a key of none of its authorities that no account holds, are
 * refused with the role hint; another account's key with a hint naming that account, unless the
 * account's `keyType` authority lists that account in `account_auths` and the key is of that
 * account's own `keyType` authority: such a key is taken with Direct Authority Mode (`strict`) off,
 * and refused in it with a hint saying so. Resolves with null when the key may be right, also when
 * the chain cannot be read; the verification that follows decides then (for safe storage,
 * `describeRefusedKey` explains its refusal).
 */
export async function validateSafeStorageKey(
  username: string,
  keyType: KeyType,
  typed: string,
  strict: boolean
): Promise<SafeStorageKeyRefusal | null> {
  try {
    const wif = await typedPrivateKey(username, keyType, typed);
    if (wif !== typed) {
      const key = await findMasterPasswordRefusal(username, keyType, wif);
      return key ? { hint: { key }, unheld: key === NOT_MASTER_PASSWORD } : null;
    }
    const refusal = await findKeyRefusal(username, keyType, wif);
    const hint = refusal && findKeyRefusalHint(refusal, username, keyType, strict);
    return hint && { hint, unheld: refusal.kind === 'unheld' };
  } catch (error) {
    logger.error(error, 'Cannot read the key authorities; leaving the key to safe storage verification');
    return null;
  }
}

/**
 * The hint for a key safe storage refused as `username`'s `keyType` key: whose key it is when the
 * chain tells it is another account's, else `fallbackHint` (the smart-signer translation key
 * `findRegistrationKeyRoleHint` gives), also when the chain cannot be read.
 */
export async function describeRefusedKey(
  username: string,
  keyType: KeyType,
  wif: string,
  strict: boolean,
  fallbackHint: string
): Promise<KeyHint> {
  const fallback = { key: fallbackHint };
  try {
    const refusal = await findKeyRefusal(username, keyType, wif);
    if (!refusal || refusal.kind === 'own-other-role' || refusal.kind === 'unheld') return fallback;
    return findKeyRefusalHint(refusal, username, keyType, strict) ?? fallback;
  } catch (error) {
    logger.error(error, 'Cannot read who holds the refused key; showing the role hint');
    return fallback;
  }
}
