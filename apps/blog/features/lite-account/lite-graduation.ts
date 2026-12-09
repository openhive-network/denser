import {
  LINK_METHOD,
  l2SignedFields,
  type L2SignedFields,
  type L2Transaction
} from '@hiveio/lite-account';
import type { SignerPopup } from '@smart-signer/lib/passkey/signer-client';
import { refuseForeignGateway, signWithRoot, type AuthorityRelay } from './lite-authority-flows.ts';
import { liteGraduationGateway, type GraduationGateway, type LinkKeys } from './lite-graduation-gateway.ts';
import { chainL2Expiration, type L1Reads } from './lite-l1-inclusion.ts';
import type { StoredLiteIdentity } from './lite-identity-record.ts';
import type { LiteKeyStore } from './lite-key-store.ts';

// Graduating a lite account to a Hive account: the signer derives the new account's keys from the
// passkey, the lite account's owner signs `link` carrying them, the gateway creates the account
// with those keys, delegates RC and relays the link. The account counts once the chain shows it
// with the signed keys; the link once the gateway's read names the account.

/** The signer's key roles (hive-passkey-signer numbering), as `getPublicKeys` returns them. */
export const GRADUATION_ROLES = { owner: 0, active: 1, memo: 3, posting: 4 } as const;
/** When to read the graduation again after the link was relayed: it lands a block or two later. */
const LINKED_POLL_MS = [2000, 3000, 4000, 6000, 8000, 12000, 15000];
/** When to read the created account: the first read right away, then while its block propagates. */
const ACCOUNT_POLL_MS = [0, 2000, 3000, 4000, 6000, 8000];

/**
 * A failed graduation step of this module's own: `signer_keys` (the signer left a role out) or
 * `keys_mismatch` (the chain does not show `account` with the signed keys).
 */
export class LiteGraduationError extends Error {
  readonly code: string;
  readonly account?: string;

  constructor(code: string, message: string, account?: string) {
    super(message);
    this.name = 'LiteGraduationError';
    this.code = code;
    this.account = account;
  }
}

/** What the flow shows: the signer's keys, the account's creation (and RC delegation), the link. */
export type GraduationStep = 'keys' | 'creating' | 'linking';

/** The deployment's pinned chain and lite_account app id, and what the relaying gateway's `/info` names. */
export type GraduationRelay = AuthorityRelay;

type SignerKey = { role: number; publicKey: string };

/** The new account's keys out of the signer's `getPublicKeys` answer (account 0, all four roles). */
export function graduationKeys(keys: readonly SignerKey[]): LinkKeys {
  const of = (role: keyof typeof GRADUATION_ROLES) => {
    const key = keys.find((item) => item.role === GRADUATION_ROLES[role])?.publicKey;
    if (!key) throw new LiteGraduationError('signer_keys', `the signer returned no ${role} key`);
    return key;
  };
  return { owner: of('owner'), active: of('active'), posting: of('posting'), memo: of('memo') };
}

/** Signs a lite_account transaction with the lite account's owner authority. */
export type OwnerSigner = (fields: L2SignedFields) => Promise<L2Transaction>;

/**
 * The owner of `identity` as a signer: for a secured identity its passkey root, in the signer
 * `popup`; else the owner key this browser holds (`openKeys`, e.g. after Safe Storage's unlock).
 */
export function graduationOwnerSigner(
  identity: StoredLiteIdentity,
  relay: GraduationRelay,
  popup: SignerPopup,
  openKeys: () => Promise<LiteKeyStore>
): OwnerSigner {
  if (!identity.secured) return async (fields) => (await openKeys()).sign('owner', fields);
  return async (fields) => (await signWithRoot(popup, fields, relay, identity.ownerPublicKey)).tx;
}

/**
 * The lite account's `link` to `account` created with `keys`, as `linkOp(name, account, keys)` builds
 * it, expiring 10 minutes after the head block time `reads` name (`chainL2Expiration`), not the local clock.
 */
async function linkFields(
  name: string,
  account: string,
  keys: LinkKeys,
  relay: GraduationRelay,
  reads?: L1Reads
): Promise<L2SignedFields> {
  const { owner, active, posting, memo } = keys;
  const op = { method: LINK_METHOD, args: { name, account, keys: { owner, active, posting, memo } } };
  return l2SignedFields(relay.accountApp, [op], await chainL2Expiration(reads));
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Whether `authority` is `key` alone: no account member, and the key's weight meets the threshold. */
function isSingleKeyAuthority(authority: unknown, key: string): boolean {
  if (!isObject(authority)) return false;
  const { weight_threshold: threshold, account_auths: accounts, key_auths: keyAuths } = authority;
  if (!Array.isArray(accounts) || accounts.length !== 0 || !Array.isArray(keyAuths) || keyAuths.length !== 1) return false;
  const [member] = keyAuths;
  return (
    Array.isArray(member) &&
    member[0] === key &&
    typeof threshold === 'number' &&
    threshold > 0 &&
    typeof member[1] === 'number' &&
    member[1] >= threshold
  );
}

/** Whether the chain's `find_accounts` entry `entry` is `name` with exactly `keys`: each role a single-key authority, and the memo key. */
export function accountHasKeys(entry: unknown, name: string, keys: LinkKeys): boolean {
  return (
    isObject(entry) &&
    entry.name === name &&
    isSingleKeyAuthority(entry.owner, keys.owner) &&
    isSingleKeyAuthority(entry.active, keys.active) &&
    isSingleKeyAuthority(entry.posting, keys.posting) &&
    entry.memo_key === keys.memo
  );
}

const sameKeys = (a: LinkKeys, b: LinkKeys) =>
  a.owner === b.owner && a.active === b.active && a.posting === b.posting && a.memo === b.memo;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reads `account` from the chain until it shows; resolves when it has exactly `keys`, rejects with
 * `keys_mismatch` when it has others or never shows in time (a failed read counts as not shown).
 */
async function verifyAccountKeys(gateway: GraduationGateway, account: string, keys: LinkKeys, wait: typeof sleep) {
  for (const delay of ACCOUNT_POLL_MS) {
    await wait(delay);
    const entry = await gateway.findAccount(account).catch(() => null);
    if (entry === null || entry === undefined) continue;
    if (accountHasKeys(entry, account, keys)) return;
    throw new LiteGraduationError('keys_mismatch', `@${account} exists with other keys than the signed ones`, account);
  }
  throw new LiteGraduationError('keys_mismatch', `@${account} did not show on the chain`, account);
}

/** Reads the graduation until it names `account` as linked; false when it never does in time. */
async function waitUntilLinked(gateway: GraduationGateway, name: string, account: string, wait: typeof sleep) {
  for (const delay of LINKED_POLL_MS) {
    await wait(delay);
    const linked = await gateway.linkedAccount(name).catch(() => null);
    if (linked === account) return true;
  }
  return false;
}

export type GraduationParams = {
  identity: StoredLiteIdentity;
  /** The Hive account name to create. */
  account: string;
  /** The signer's `getPublicKeys` for the four roles of account 0. */
  readKeys: () => Promise<readonly SignerKey[]>;
  /** The lite account's owner (`graduationOwnerSigner`). */
  signOwner: OwnerSigner;
  relay: GraduationRelay;
  onStep: (step: GraduationStep) => void;
  /** Called once the chain shows the account with the signed keys, before the link is confirmed: the caller records it. */
  onCreated: (account: string, keys: LinkKeys) => void;
  gateway?: GraduationGateway;
  /** Where the head block time the link's expiration counts from is read: the browser's API nodes unless given. */
  l1Reads?: L1Reads;
  wait?: typeof sleep;
};

/** How a graduation ended: the account exists with the signed keys; `linked` is false when the link must be retried. */
export type GraduationOutcome = { account: string; keys: LinkKeys; linked: boolean };

/**
 * Graduates the lite account `identity` to the Hive account `account`. Rejects with
 * `gateway_mismatch` before anything is signed when the gateway names another chain or app than the
 * pinned ones (`refuseForeignGateway`), with the signer's or the gateway's error when the account was not created (nothing has changed then), and with
 * `keys_mismatch` when the gateway's account does not show with the signed keys (`onCreated` is
 * not called then); else resolves, with `linked` false when the gateway's link broadcast failed or
 * never showed up.
 */
export async function graduateLiteAccount({
  identity,
  account,
  readKeys,
  signOwner,
  relay,
  onStep,
  onCreated,
  gateway = liteGraduationGateway,
  l1Reads,
  wait = sleep
}: GraduationParams): Promise<GraduationOutcome> {
  refuseForeignGateway(relay);
  onStep('keys');
  const keys = graduationKeys(await readKeys());
  const tx = await signOwner(await linkFields(identity.name, account, keys, relay, l1Reads));
  onStep('creating');
  const created = await gateway.graduate({ tx });
  if (created.account !== account || (created.keys && !sameKeys(created.keys, keys))) {
    throw new LiteGraduationError('keys_mismatch', `the gateway answered @${created.account} with other keys`, created.account);
  }
  await verifyAccountKeys(gateway, account, keys, wait);
  onCreated(account, keys);
  onStep('linking');
  const linked = created.link_trx_id !== null && (await waitUntilLinked(gateway, identity.name, account, wait));
  return { account, keys, linked };
}

export type RetryLinkParams = Pick<
  GraduationParams,
  'identity' | 'account' | 'readKeys' | 'signOwner' | 'relay' | 'onCreated' | 'gateway' | 'l1Reads' | 'wait'
> & {
  /** Called once the link is signed (the signer is no longer needed). */
  onSigned?: () => void;
};

/**
 * Relays the lite account's `link` to the existing `account` again through `/l2`, signed afresh by
 * the owner with the signer's keys (the first one's expiration may have passed). Rejects with
 * `gateway_mismatch` before signing as `graduateLiteAccount` does, with `keys_mismatch` before relaying when the chain does not show `account` with those keys; else
 * calls `onCreated`, relays, and resolves with whether the gateway's read shows the link.
 */
export async function retryLiteLink({
  identity,
  account,
  readKeys,
  signOwner,
  relay,
  onCreated,
  onSigned,
  gateway = liteGraduationGateway,
  l1Reads,
  wait = sleep
}: RetryLinkParams): Promise<boolean> {
  refuseForeignGateway(relay);
  const keys = graduationKeys(await readKeys());
  const tx = await signOwner(await linkFields(identity.name, account, keys, relay, l1Reads));
  onSigned?.();
  await verifyAccountKeys(gateway, account, keys, wait);
  onCreated(account, keys);
  await gateway.relayLink(tx);
  return waitUntilLinked(gateway, identity.name, account, wait);
}
