import type { KeyType } from '@smart-signer/types/common';

/** How far from the server's clock a login transaction's expiration may be, either way */
const MAX_EXPIRATION_DISTANCE_MS = 24 * 60 * 60 * 1000;

/** The fields of a transaction as `toApi()` gives it; one read back from a block or history has more */
const TRANSACTION_KEYS = new Set(['ref_block_num', 'ref_block_prefix', 'expiration', 'operations', 'extensions', 'signatures']);
const OPERATION_KEYS = new Set(['type', 'value']);
const CUSTOM_JSON_KEYS = new Set(['required_auths', 'required_posting_auths', 'id', 'json']);

const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;

// A chain time: UTC, without a zone
const CHAIN_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

/** What the login request claims its transaction proves */
export interface ILoginClaim {
  username: string;
  keyType: `${KeyType}`;
  loginType: string;
  /** The challenge this deployment issued to the request's browser */
  challenge: string;
}

/**
 * Why a login transaction does not prove the claim: `shape` when it is not exactly the login
 * transaction denser's sign-in builds for it, `clock` when it is but expires more than 24 hours from
 * the server's clock (the signing device's clock is off).
 */
export type LoginTransactionRefusal = 'shape' | 'clock';

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (record: JsonRecord, allowed: Set<string>): boolean =>
  Object.keys(record).every((key) => allowed.has(key));

const isEmptyList = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.length === 0);

const namesOnly = (value: unknown, username: string): boolean =>
  Array.isArray(value) && value.length === 1 && value[0] === username;

/** The `custom_json_operation` value of `tx` when it is its one operation and `tx` has only a transaction's fields */
function loneCustomJson(tx: unknown): JsonRecord | undefined {
  if (!isRecord(tx) || !hasOnlyKeys(tx, TRANSACTION_KEYS) || !isEmptyList(tx.extensions)) return undefined;
  const { operations } = tx;
  if (!Array.isArray(operations) || operations.length !== 1) return undefined;
  const [operation] = operations;
  if (!isRecord(operation) || !hasOnlyKeys(operation, OPERATION_KEYS)) return undefined;
  if (operation.type !== 'custom_json_operation' || !isRecord(operation.value)) return undefined;
  return hasOnlyKeys(operation.value, CUSTOM_JSON_KEYS) ? operation.value : undefined;
}

/**
 * Whether `value` is an unsigned integer of at most `max`. An API node and wax may read another number
 * differently (of one that is too large a node keeps the low bits, wax takes the largest that fits):
 * the node would verify the signature while wax reads keys from it that did not sign.
 */
const isUnsigned = (value: unknown, max: number): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

/** Whether the account is the only authority of the key type signed with, and no authority of the other kind is named */
function authoritiesMatch(customJson: JsonRecord, { username, keyType }: ILoginClaim): boolean {
  const [own, other] =
    keyType === 'active'
      ? [customJson.required_auths, customJson.required_posting_auths]
      : [customJson.required_posting_auths, customJson.required_auths];
  return namesOnly(own, username) && isEmptyList(other);
}

/** The expiration of `tx` in ms since the epoch, or undefined when it has no chain time there */
function expirationOf(tx: JsonRecord): number | undefined {
  const { expiration } = tx;
  if (typeof expiration !== 'string' || !CHAIN_TIME_PATTERN.test(expiration)) return undefined;
  const time = Date.parse(`${expiration}Z`);
  return Number.isNaN(time) ? undefined : time;
}

/**
 * Why `tx` (a parsed `txJSON`) does not prove `claim` at `now`, or undefined when it does: exactly
 * one `custom_json_operation` with id `denser_<loginType>`, the account as the only authority of the
 * key type and none of the other kind, and `json` the issued challenge as `getOperationForLogin`
 * writes it; a reference block in numbers that fit their fields; and an expiration within 24 hours
 * of `now`. Its signature is not checked here.
 */
export function loginTransactionRefusal(tx: unknown, claim: ILoginClaim, now = Date.now()): LoginTransactionRefusal | undefined {
  const customJson = loneCustomJson(tx);
  if (!customJson || !isRecord(tx)) return 'shape';
  if (!isUnsigned(tx.ref_block_num, MAX_UINT16) || !isUnsigned(tx.ref_block_prefix, MAX_UINT32)) return 'shape';
  if (customJson.id !== `denser_${claim.loginType}` || !authoritiesMatch(customJson, claim)) return 'shape';
  if (customJson.json !== JSON.stringify({ challenge: claim.challenge })) return 'shape';
  const expiration = expirationOf(tx);
  if (expiration === undefined) return 'shape';
  return Math.abs(expiration - now) > MAX_EXPIRATION_DISTANCE_MS ? 'clock' : undefined;
}
