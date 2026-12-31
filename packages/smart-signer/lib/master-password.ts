import { getChain } from '@hive/common-hiveio-packages';
import { takesMasterPassword } from '@smart-signer/lib/master-password-policy';

/**
 * The smart-signer translation key of the placeholder of a field asking for the `keyType` key:
 * `keyPlaceholder`, or where the field takes the master password as well, one telling so.
 */
export function typedKeyPlaceholder(keyType: string, keyPlaceholder: string): string {
  return takesMasterPassword(keyType) ? 'login_form.active_key_or_master_password' : keyPlaceholder;
}

/**
 * The private key `typed` stands for as `username`'s `keyType` key: itself, or, where the master
 * password is taken as well and `typed` is no private key, the key it derives for that role as the
 * master password. Only that key goes on, to sign and to be kept; the text stays in the page.
 */
export async function typedPrivateKey(username: string, keyType: string, typed: string): Promise<string> {
  if (!takesMasterPassword(keyType)) return typed;
  const chain = await getChain();
  try {
    chain.calculatePublicKey(typed);
    return typed;
  } catch {
    return chain.getPrivateKeyFromPassword(username, keyType, typed).wifPrivateKey;
  }
}

/**
 * Whether `password`, chosen for `username`'s new safe storage, is the account's master password: the
 * one deriving the account's `keyType` key entered next to it, as `typed` (`typedPrivateKey`).
 */
export async function isMasterPassword(
  username: string,
  keyType: string,
  typed: string,
  password: string
): Promise<boolean> {
  try {
    const chain = await getChain();
    const publicKey = chain.calculatePublicKey(await typedPrivateKey(username, keyType, typed));
    return chain.getPrivateKeyFromPassword(username, keyType, password).associatedPublicKey === publicKey;
  } catch {
    return false;
  }
}
