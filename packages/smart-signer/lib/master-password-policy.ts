let isTaken = false;

/**
 * Has this app take the account's master password wherever it asks for the active key. The wallet
 * calls it as it starts, as Condenser's wallet takes the password. The blog, which shows everyone's
 * posts, does not: it asks for keys alone, as Condenser's blog did.
 */
export function takeMasterPassword(): void {
  isTaken = true;
}

/** Whether a field asking for the `keyType` key takes the account's master password as well */
export function takesMasterPassword(keyType: string): boolean {
  return isTaken && keyType === 'active';
}
