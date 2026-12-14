// A leading `#` asks for a memo to be encrypted, and marks one that was (hive-js, Keychain).
const ENCRYPTED_MEMO_MARKER = '#';

/** A memo's ciphertext, with the plaintext and recipient it was made for. */
export interface EncryptedMemo {
  plaintext: string;
  toAccount: string;
  ciphertext: string;
}

/** True for a stored value that is an `EncryptedMemo`. */
export const isEncryptedMemo = (value: unknown): value is EncryptedMemo =>
  typeof value === 'object' &&
  value !== null &&
  'plaintext' in value &&
  typeof value.plaintext === 'string' &&
  'toAccount' in value &&
  typeof value.toAccount === 'string' &&
  'ciphertext' in value &&
  typeof value.ciphertext === 'string';

export const hasEncryptedMemoMarker = (memo: string): boolean => memo.startsWith(ENCRYPTED_MEMO_MARKER);

/** True for a memo asking to be encrypted with nothing to encrypt: only `#`, or `#` and whitespace. */
export const isMarkerOnlyMemo = (memo: string): boolean =>
  hasEncryptedMemoMarker(memo) && memo.slice(ENCRYPTED_MEMO_MARKER.length).trim() === '';

/**
 * The memo to broadcast for `memo` sent to `toAccount`: the memo itself when it does not start with
 * `#`, otherwise the ciphertext made for exactly that plaintext and recipient. Returns null when
 * there is none, so that a memo meant to be encrypted is never broadcast in clear.
 */
export function memoToBroadcast(
  memo: string,
  toAccount: string,
  encrypted: EncryptedMemo | null
): string | null {
  if (!hasEncryptedMemoMarker(memo)) return memo;
  if (encrypted?.plaintext === memo && encrypted.toAccount === toAccount) return encrypted.ciphertext;
  return null;
}
