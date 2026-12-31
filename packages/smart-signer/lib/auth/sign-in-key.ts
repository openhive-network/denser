import type { User } from '@smart-signer/types/common';
import { findKeyRole, isKeyOfOtherRole, type AccountAuthorities } from '@smart-signer/lib/validators/key-role';
import { errorNameAndMessage } from '@transaction/lib/describe-error';
import { getAccount } from '@transaction/lib/hive-api';
import { getLogger } from '@hive/ui/lib/logging';

const logger = getLogger('app');

/**
 * Whether the account, read from an API node now, still has the key `user` signed in with, in a role
 * that signs as its `keyType` key: a session lives on after its account changed its keys. False too
 * when the session knows no key of the account's own, or when the account cannot be read.
 */
export async function isSignInKeyCurrent({
  username,
  keyType,
  signInPublicKey
}: Pick<User, 'username' | 'keyType' | 'signInPublicKey'>): Promise<boolean> {
  if (!signInPublicKey) return false;
  try {
    const account: AccountAuthorities | undefined = await getAccount(username);
    if (!account || !findKeyRole(account, signInPublicKey)) return false;
    return !isKeyOfOtherRole(account, signInPublicKey, keyType);
  } catch (error) {
    logger.error('Cannot check the sign-in key of %s: %s', username, errorNameAndMessage(error));
    return false;
  }
}
