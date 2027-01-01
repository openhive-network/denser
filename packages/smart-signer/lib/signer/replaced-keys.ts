import {
  parseStoredWif,
  removeStoredWifKeys,
  storedWifKeys,
  wifCredentialKey
} from '@smart-signer/lib/signer/credential-storage';
import { forgetTabWif, getTabWif, rememberTabWif } from '@smart-signer/lib/signer/tab-credentials';
import { isStorageAvailable } from '@smart-signer/lib/utils';

/**
 * Forgets `wif`, which the account no longer accepts as `username`'s `keyType` key, wherever this browser
 * remembers it as that key: in this tab's memory, saved in plaintext, or in a login kept from Condenser, which
 * would bring it back. Another key remembered in one of these places stays. Announcing the change
 * (`notifySafeStorageKeysChanged`) is left to the caller.
 */
export function forgetReplacedKey(username: string, keyType: string, wif: string): void {
  const storage = window.localStorage;
  const entry = wifCredentialKey(username, keyType);
  if (getTabWif(username, keyType) === wif) forgetTabWif(username, keyType);
  if (parseStoredWif(storage.getItem(entry)) === wif) storage.removeItem(entry);
  // With that entry gone, the key kept from Condenser is the one read
  const isStillRead = storedWifKeys(storage, username).some((key) => key.keyType === keyType && key.wif === wif);
  if (isStillRead) removeStoredWifKeys(storage, username, [keyType]);
}

/**
 * Keeps the new key of each role of `username` that this browser remembered the replaced key of, so a WIF
 * session goes on signing once the keys were changed to `wifs`. In this tab's memory only, also where the
 * replaced key was saved in plaintext: that one is removed, and the new one never saved so. Announcing the
 * change is left to the caller, as above.
 */
export function replaceRememberedKeys(
  username: string,
  wifs: Partial<Record<'posting' | 'active', string>>
): void {
  const storage = isStorageAvailable('localStorage') ? window.localStorage : null;
  const saved = storage ? storedWifKeys(storage, username).map(({ keyType }) => keyType) : [];
  for (const role of ['posting', 'active'] as const) {
    const wif = wifs[role];
    const isSaved = saved.includes(role);
    if (!wif || (!isSaved && getTabWif(username, role) === null)) continue;
    rememberTabWif(username, [role], wif);
    if (storage && isSaved) removeStoredWifKeys(storage, username, [role]);
  }
}
