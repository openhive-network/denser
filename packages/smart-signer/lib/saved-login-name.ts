/** What a browser may save for an account besides the key it signs in with */
const SECRET_NAMES = {
  safeStorage: 'Safe Storage',
  googleDrive: 'Google Drive',
  posting: 'posting key',
  active: 'active key',
  owner: 'owner key',
  memo: 'memo key'
} as const;

export type SavedSecret = keyof typeof SECRET_NAMES;

const suffixOf = (secret: SavedSecret) => ` (${SECRET_NAMES[secret]})`;

/**
 * The user name a browser's password manager saves a secret of `username` under. It keeps one
 * password for each user name of a site, and offers to replace it with the one entered next, so a
 * secret of its own needs a name of its own. The bare account name is that of the key the account
 * signs in with, as Condenser's login form has it saved. Not translated: another name would be
 * another entry.
 */
export function savedLoginName(username: string, secret: SavedSecret): string {
  return username && username + suffixOf(secret);
}

/**
 * The account of a name typed, picked from the browser's list or filled in by it, and the secret it
 * has saved under that name where it is a `savedLoginName`
 */
export function readLoginName(name: string): { account: string; secret: SavedSecret | null } {
  const secrets = Object.keys(SECRET_NAMES) as SavedSecret[];
  const secret = secrets.find((candidate) => name.endsWith(suffixOf(candidate))) ?? null;
  return { account: secret ? name.slice(0, -suffixOf(secret).length) : name, secret };
}
