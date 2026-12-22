import type { OwnerHistory } from '@hive/common-hiveio-packages';

/** An owner authority the account replaced, and until when `recover_account` can still prove it */
export interface OwnerChange {
  /** When the authority stopped being the account's owner authority */
  replacedAt: Date;
  /** The end of the recovery period of the replaced authority */
  recoverableUntil: Date;
}

/**
 * What an account's owner history tells about a refused credential: `replacedKey` when the credential
 * was one of its replaced owner keys, else every owner change still recoverable, oldest first.
 */
export type OwnerChangeNotice = {
  account: string;
  recoveryAccount: string;
} & ({ kind: 'replaced-key'; change: OwnerChange } | { kind: 'changed'; changes: OwnerChange[] });

/** The key computations of wax that tell which owner key a typed credential stands for */
export interface OwnerKeyDerivation {
  /** Throws when `wif` is not a private key */
  publicKeyOf: (wif: string) => string;
  ownerKeyFromPassword: (account: string, password: string) => string;
}

const MICROSECONDS_PER_MILLISECOND = 1000;

/** A chain timestamp, which carries no zone designator and is UTC */
function chainTime(timestamp: string): Date {
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(timestamp) ? timestamp : `${timestamp}Z`);
}

/**
 * `HIVE_OWNER_AUTH_RECOVERY_PERIOD` of `database_api.get_config`, microseconds, in milliseconds.
 *
 * @throws {RangeError} when the value is not a positive number
 */
export function recoveryPeriodMs(configValue: number | string): number {
  const microseconds = Number(configValue);
  if (!Number.isFinite(microseconds) || microseconds <= 0) {
    throw new RangeError(`Unexpected owner recovery period: ${configValue}`);
  }
  return microseconds / MICROSECONDS_PER_MILLISECOND;
}

/**
 * The public key a typed credential proves as an owner key: its own for a private key, else the
 * owner key it derives as `account`'s master password.
 */
export function typedOwnerKey(account: string, typed: string, derivation: OwnerKeyDerivation): string {
  try {
    return derivation.publicKeyOf(typed);
  } catch {
    return derivation.ownerKeyFromPassword(account, typed);
  }
}

function ownerChangeOf(entry: OwnerHistory[number], periodMs: number): OwnerChange {
  const replacedAt = chainTime(entry.last_valid_time);
  return { replacedAt, recoverableUntil: new Date(replacedAt.getTime() + periodMs) };
}

/** Whether `publicKey` alone meets the threshold of the authority the entry replaced */
function provesReplacedAuthority(entry: OwnerHistory[number], publicKey: string): boolean {
  const { key_auths, weight_threshold } = entry.previous_owner_authority;
  return key_auths.some(([key, weight]) => key === publicKey && weight >= weight_threshold);
}

/**
 * The notice for a credential refused for `account`, whose owner key `typedKey` stands for, from the
 * account's owner history: null when no entry is still recoverable at `now`. A key that alone proves
 * a replaced authority names the latest such entry.
 */
export function ownerChangeNotice({
  account,
  recoveryAccount,
  history,
  periodMs,
  typedKey,
  now
}: {
  account: string;
  recoveryAccount: string;
  history: OwnerHistory;
  periodMs: number;
  typedKey: string;
  now: Date;
}): OwnerChangeNotice | null {
  const recoverable = history
    .map((entry) => ({ entry, change: ownerChangeOf(entry, periodMs) }))
    .filter(({ change }) => change.recoverableUntil.getTime() > now.getTime())
    .sort((a, b) => a.change.replacedAt.getTime() - b.change.replacedAt.getTime());
  if (recoverable.length === 0) return null;
  const proven = recoverable.filter(({ entry }) => provesReplacedAuthority(entry, typedKey)).at(-1);
  if (proven) return { account, recoveryAccount, kind: 'replaced-key', change: proven.change };
  return { account, recoveryAccount, kind: 'changed', changes: recoverable.map(({ change }) => change) };
}
