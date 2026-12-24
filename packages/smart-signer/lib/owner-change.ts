import type { OwnerHistory } from '@hive/common-hiveio-packages';

/** An owner authority the account replaced, and until when `recover_account` can still prove it */
export interface OwnerChange {
  /** When the authority stopped being the account's owner authority */
  replacedAt: Date;
  /**
   * The end of the recovery period of the replaced authority; null when the node's recovery period
   * differs from the chain's (`confirmsRecoveryPeriod`)
   */
  recoverableUntil: Date | null;
}

/**
 * What an account's owner history tells about a refused credential: `replacedKey` when the credential
 * was one of its replaced owner keys, else every owner change still recoverable, oldest first.
 */
export type OwnerChangeNotice = {
  account: string;
  /** The account's recovery account, null when the node's answer is not an account name */
  recoveryAccount: string | null;
} & ({ kind: 'replaced-key'; change: OwnerChange } | { kind: 'changed'; changes: OwnerChange[] });

/** The key computations of wax that tell which owner key a typed credential stands for */
export interface OwnerKeyDerivation {
  /** Throws when `wif` is not a private key */
  publicKeyOf: (wif: string) => string;
  ownerKeyFromPassword: (account: string, password: string) => string;
}

const MICROSECONDS_PER_MILLISECOND = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** HIVE_OWNER_AUTH_RECOVERY_PERIOD of the chain */
const OWNER_RECOVERY_PERIOD_MS = 30 * DAY_MS;
/** At most this many changes are named, the latest ones */
const MAX_NAMED_CHANGES = 3;
/** A chain timestamp: UTC, seconds, no zone designator */
const CHAIN_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/;

/** The time of a chain timestamp, null when `timestamp` is not one */
function chainTime(timestamp: unknown): Date | null {
  if (typeof timestamp !== 'string' || !CHAIN_TIME.test(timestamp)) return null;
  const time = new Date(`${timestamp}Z`);
  return Number.isNaN(time.getTime()) ? null : time;
}

/**
 * Whether `HIVE_OWNER_AUTH_RECOVERY_PERIOD` of `database_api.get_config`, microseconds, is the
 * chain's recovery period. The period the notice reckons with is the app's own; the node's value
 * only confirms the deadline it shows.
 */
export function confirmsRecoveryPeriod(configValue: unknown): boolean {
  if (typeof configValue !== 'number' && typeof configValue !== 'string') return false;
  return Number(configValue) / MICROSECONDS_PER_MILLISECOND === OWNER_RECOVERY_PERIOD_MS;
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

/** Whether `publicKey` alone meets the threshold of the authority the entry replaced */
function provesReplacedAuthority(entry: OwnerHistory[number], publicKey: string): boolean {
  const { key_auths, weight_threshold } = entry.previous_owner_authority;
  return key_auths.some(([key, weight]) => key === publicKey && weight >= weight_threshold);
}

/**
 * The notice for a credential refused for `account`, whose owner key `typedKey` stands for, from the
 * account's owner history: null when no entry is still recoverable at `now`. An entry whose
 * `last_valid_time` is no chain time, or lies after `now`, is left out. A key that alone proves a
 * replaced authority names the latest such entry; else the latest MAX_NAMED_CHANGES changes are
 * named. Deadlines are given only when `periodConfirmed`.
 */
export function ownerChangeNotice({
  account,
  recoveryAccount,
  history,
  periodConfirmed,
  typedKey,
  now
}: {
  account: string;
  recoveryAccount: string | null;
  history: OwnerHistory;
  periodConfirmed: boolean;
  typedKey: string;
  now: Date;
}): OwnerChangeNotice | null {
  const recoverable = history
    .flatMap((entry) => {
      const replacedAt = chainTime(entry.last_valid_time);
      if (!replacedAt || replacedAt.getTime() > now.getTime()) return [];
      const deadline = new Date(replacedAt.getTime() + OWNER_RECOVERY_PERIOD_MS);
      if (deadline.getTime() <= now.getTime()) return [];
      return [{ entry, change: { replacedAt, recoverableUntil: periodConfirmed ? deadline : null } }];
    })
    .sort((a, b) => a.change.replacedAt.getTime() - b.change.replacedAt.getTime());
  if (recoverable.length === 0) return null;
  const proven = recoverable.filter(({ entry }) => provesReplacedAuthority(entry, typedKey)).at(-1);
  if (proven) return { account, recoveryAccount, kind: 'replaced-key', change: proven.change };
  const changes = recoverable.slice(-MAX_NAMED_CHANGES).map(({ change }) => change);
  return { account, recoveryAccount, kind: 'changed', changes };
}
