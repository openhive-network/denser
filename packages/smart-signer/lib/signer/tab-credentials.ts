/**
 * Signing secrets kept in this page's memory, per account: WIF keys the user chose to remember for
 * the tab, and the keys read from the Google Drive wallet, each until it sits unused for its idle
 * time. Never written to browser storage, so they survive client-side navigation but not a reload,
 * and no other tab sees them.
 */

interface IdleKey {
  wif: string;
  idleMs: number;
  lastUse: number;
  cancelExpiry: () => void;
}

const wifKeys = new Map<string, string>();
const driveKeys = new Map<string, IdleKey>();

/** How often the secrets of one account, and those of every account, were forgotten */
const forgottenOfAccount = new Map<string, number>();
let forgottenOfAll = 0;

/**
 * A token of the times `username`'s tab secrets were forgotten: taken before reading or asking for
 * a secret and compared before keeping it, it tells whether a sign-out or an account switch came in
 * between. A key replaced, one expired after its idle time, and WIF keys forgotten alone
 * (`forgetTabWif`, `forgetTabWifKeys`) leave it unchanged.
 */
export function credentialEpoch(username: string): number {
  return forgottenOfAll + (forgottenOfAccount.get(username) ?? 0);
}

const wifEntry = (username: string, keyType: string) => `${username}@${keyType}`;

/** Keep `wif` as `username`'s key of each of `keyTypes` for the life of the tab. */
export function rememberTabWif(username: string, keyTypes: readonly string[], wif: string): void {
  for (const keyType of keyTypes) wifKeys.set(wifEntry(username, keyType), wif);
}

/** The `keyType` WIF key remembered for `username` in this tab, or null. */
export function getTabWif(username: string, keyType: string): string | null {
  return wifKeys.get(wifEntry(username, keyType)) ?? null;
}

/**
 * The key types the WIF key remembered as `username`'s `keyType` key is remembered as, `keyType`
 * among them: more than one for an account using one key pair for several. None when none is kept.
 */
export function tabWifKeyTypes(username: string, keyType: string): string[] {
  const wif = getTabWif(username, keyType);
  if (wif === null) return [];
  const prefix = wifEntry(username, '');
  return [...wifKeys]
    .filter(([entry, value]) => entry.startsWith(prefix) && value === wif)
    .map(([entry]) => entry.slice(prefix.length));
}

function forgetDriveKey(entry: string): void {
  driveKeys.get(entry)?.cancelExpiry();
  driveKeys.delete(entry);
}

/** Forgets the Drive key kept as `entry` once it has sat unused for its idle time */
function scheduleDriveKeyExpiry(entry: string, key: IdleKey): void {
  const timer = setTimeout(() => {
    if (driveKeys.get(entry) === key) forgetDriveKey(entry);
  }, key.idleMs);
  key.cancelExpiry = () => clearTimeout(timer);
}

/**
 * Keep `wif`, read from the Google Drive wallet, as `username`'s `keyType` key until `idleSeconds`
 * pass without `getDriveKey` asking for it. Keeps nothing when `username`'s secrets were forgotten
 * since `epoch`, their `credentialEpoch` before the wallet was read. Returns whether it is kept.
 */
export function rememberDriveKey(
  username: string,
  keyType: string,
  wif: string,
  idleSeconds: number,
  epoch: number
): boolean {
  if (credentialEpoch(username) !== epoch) return false;
  const entry = wifEntry(username, keyType);
  forgetDriveKey(entry);
  const key: IdleKey = { wif, idleMs: idleSeconds * 1000, lastUse: Date.now(), cancelExpiry: () => {} };
  driveKeys.set(entry, key);
  scheduleDriveKeyExpiry(entry, key);
  return true;
}

/**
 * The `keyType` key read from the Google Drive wallet and kept for `username`, restarting its idle
 * time; null when none is kept or it sat unused for its idle time, its expiry timer having been held
 * back (as a hidden tab's timers are).
 */
export function getDriveKey(username: string, keyType: string): string | null {
  const entry = wifEntry(username, keyType);
  const key = driveKeys.get(entry);
  if (!key) return null;
  const now = Date.now();
  if (now - key.lastUse >= key.idleMs) {
    forgetDriveKey(entry);
    return null;
  }
  key.lastUse = now;
  key.cancelExpiry();
  scheduleDriveKeyExpiry(entry, key);
  return key.wif;
}

/** Forget the keys of every role read from the Google Drive wallet and kept for `username`. */
export function forgetDriveKeys(username: string): void {
  forgottenOfAccount.set(username, (forgottenOfAccount.get(username) ?? 0) + 1);
  const prefix = wifEntry(username, '');
  for (const entry of [...driveKeys.keys()]) {
    if (entry.startsWith(prefix)) forgetDriveKey(entry);
  }
}

/** Forget the `keyType` WIF key remembered for `username` in this tab; those of its other roles stay. */
export function forgetTabWif(username: string, keyType: string): void {
  wifKeys.delete(wifEntry(username, keyType));
}

/** Forget the WIF keys of every role remembered for `username` in this tab. */
export function forgetTabWifKeys(username: string): void {
  const prefix = wifEntry(username, '');
  for (const entry of [...wifKeys.keys()]) {
    if (entry.startsWith(prefix)) wifKeys.delete(entry);
  }
}

/** Forget every secret kept for `username` in this tab. */
export function forgetTabCredentials(username: string): void {
  forgetTabWifKeys(username);
  forgetDriveKeys(username);
}

/** Forget the secrets of every account kept in this tab. */
export function forgetAllTabCredentials(): void {
  forgottenOfAll += 1;
  wifKeys.clear();
  for (const entry of [...driveKeys.keys()]) forgetDriveKey(entry);
}
