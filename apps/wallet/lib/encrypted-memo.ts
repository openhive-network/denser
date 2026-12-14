// A leading `#` asks for a memo to be encrypted, and marks one that was (hive-js, Keychain).
const ENCRYPTED_MEMO_MARKER = '#';

/** A memo's ciphertext, with the plaintext and recipient it was made for. Held in page memory only. */
export interface EncryptedMemo {
  plaintext: string;
  toAccount: string;
  ciphertext: string;
}

/** An `EncryptedMemo` as stored for a retry: without its plaintext, which the scope names by digest only. */
export interface KeptEncryptedMemo {
  toAccount: string;
  ciphertext: string;
}

/** True for a stored value that is a `KeptEncryptedMemo`; one holding a plaintext is refused, not kept on. */
export const isKeptEncryptedMemo = (value: unknown): value is KeptEncryptedMemo =>
  typeof value === 'object' &&
  value !== null &&
  !('plaintext' in value) &&
  'toAccount' in value &&
  typeof value.toAccount === 'string' &&
  'ciphertext' in value &&
  typeof value.ciphertext === 'string';

/**
 * The retry scope of a memo `fromAccount` encrypts to `toAccount`: one per sender, recipient and plaintext,
 * the plaintext named by a SHA-256 digest, so that storage never holds it and another memo does not replace it.
 */
export async function encryptedMemoScope(fromAccount: string, toAccount: string, plaintext: string): Promise<string> {
  // Account names hold no line break: the parts cannot run into each other
  const hashed = new TextEncoder().encode(`${fromAccount}\n${toAccount}\n${plaintext}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', hashed));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${fromAccount}/transfers/${toAccount}/${hex}`;
}

/** The `EncryptedMemo` of `plaintext` a kept memo is, when it was made for `toAccount`, else null. */
export function restoreEncryptedMemo(
  plaintext: string,
  toAccount: string,
  kept: KeptEncryptedMemo | undefined
): EncryptedMemo | null {
  if (kept?.toAccount !== toAccount) return null;
  return { plaintext, toAccount, ciphertext: kept.ciphertext };
}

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
