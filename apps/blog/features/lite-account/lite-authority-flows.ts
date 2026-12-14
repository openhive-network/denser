import {
  addDevice,
  enrollRoot,
  generateKeyPair,
  relayL2,
  removeDevice,
  renewDevice,
  unsignedL2Transaction,
  type AuthorityKeyMemberView,
  type JcsObject,
  type JcsValue,
  type L2SignedFields,
  type L2Transaction,
  type LiteAuthorityView,
  type MemberMeta
} from '@hiveio/lite-account';
import {
  DEVICE_LIFETIME_DAYS,
  chainTimeAfterDays,
  identityKeys,
  isKeyMember,
  passkeyRoot,
  vouchAuthority,
  withinDeviceLifetime,
  type ApprovedDevice,
  type VouchedKeys
} from './lite-authority-state';
import { fetchLiteAuthority, LiteAuthorityError } from './lite-authority-query';
import { liteGatewayEndpoint } from './lite-endpoints';
import { liteKeyStoreKind, securedIdentity, signedInIdentity, type StoredLiteIdentity } from './lite-identity-record';
import { openLiteKeyStore } from './open-lite-key-store';
import { authenticatorMeta } from './lite-passkey-label';
import { chainL2Expiration, confirmIncludedOnL1, appL1Reads, type L1Reads } from './lite-l1-inclusion';
import { SIGNER_ROLES, SignerError, type SignerAuthenticator, type SignerPopup } from '@smart-signer/lib/passkey/signer-client';

// The passkey flows of a lite account: each edits one role with `lite_account.update_authority`,
// relays it through the gateway's `/l2` and waits until the gateway's authority read shows it.
// The builders restate every member of the role they edit from the gateway's read, which is
// untrusted: each owner- or root-signed edit is built only from a read `vouchedView` let through.

/** When to read the authority again after a relay: the edit lands a block or two after the 202. */
const APPLIED_POLL_MS = [2000, 3000, 4000, 6000, 8000, 12000, 15000];

/** A chain and lite_account app id: what the edits are signed for. */
export type LiteChainApp = { chainId: string; accountApp: string };

/**
 * The relaying gateway: the deployment's pinned chain and lite_account app id, which every edit is
 * signed for and looked up under, and what the gateway's `/info` names (`gateway`).
 */
export type AuthorityRelay = LiteChainApp & { gateway: LiteChainApp };

/**
 * `gateway_mismatch` unless the gateway's `/info` names the pinned chain and lite_account app: a
 * gateway naming others could take an edit signed for them and broadcast it where lite_account
 * never applies it. Checked before anything is read or signed.
 */
export function refuseForeignGateway(relay: AuthorityRelay): void {
  if (relay.gateway.chainId.toLowerCase() !== relay.chainId.toLowerCase())
    throw new LiteAuthorityError('gateway_mismatch', `the gateway names chain ${relay.gateway.chainId}, not ${relay.chainId}`);
  if (relay.gateway.accountApp !== relay.accountApp)
    throw new LiteAuthorityError('gateway_mismatch', `the gateway names app ${relay.gateway.accountApp}, not ${relay.accountApp}`);
}

/**
 * An edit's app and expiration, counted from the head block time `reads` give (`chainL2Expiration`),
 * not the local clock. Read before the authority read is vouched for, so that no await comes between
 * the vouch and the build signed over it.
 */
const chainTxOptions = async (relay: AuthorityRelay, reads?: L1Reads) => ({
  app: relay.accountApp,
  expiration: await chainL2Expiration(reads)
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads the authority until `applied` holds; `not_applied` when it never does (the chain refused the edit, or it is slow). */
async function waitUntilApplied(
  name: string,
  applied: (view: LiteAuthorityView) => boolean,
  wait: typeof sleep = sleep
): Promise<LiteAuthorityView> {
  for (const delay of APPLIED_POLL_MS) {
    await wait(delay);
    const view = await fetchLiteAuthority(name).catch(() => null);
    if (view && applied(view)) return view;
  }
  throw new LiteAuthorityError('not_applied', `the authority edit of ${name} did not show up`);
}

const unexpectedMember = (view: LiteAuthorityView, member: string) =>
  new LiteAuthorityError('unexpected_member', `the authority read of ${view.name} holds ${member}`, member);

const isApproved = (device: ApprovedDevice, approvedDevices: readonly ApprovedDevice[]): boolean =>
  approvedDevices.some((approved) => approved.key === device.key && approved.expires === device.expires);

/**
 * `view`, when it holds only what this browser vouches for (`vouched`) and the other devices the
 * user approved (`approvedDevices`: each key with the `expires` it was shown, as `vouchAuthority`
 * lists them); otherwise `unexpected_member` naming the first other member, or an approved device
 * whose `expires` changed since, before anything is signed.
 */
function vouchedView(
  view: LiteAuthorityView,
  vouched: VouchedKeys,
  approvedDevices: readonly ApprovedDevice[] = []
): LiteAuthorityView {
  const vouch = vouchAuthority(view, vouched);
  const member = vouch.ok ? vouch.devices.find((device) => !isApproved(device, approvedDevices))?.key : vouch.member;
  if (member === undefined) return view;
  throw unexpectedMember(view, member);
}

async function relayAndWait(name: string, tx: L2Transaction, applied: (view: LiteAuthorityView) => boolean) {
  await relayL2(liteGatewayEndpoint(), tx);
  return waitUntilApplied(name, applied);
}

/**
 * The root's signature from the signer: the transaction relayed is the one built here, with the
 * signer's signatures; and what the signer reports answered.
 */
export async function signWithRoot(
  popup: SignerPopup,
  fields: L2SignedFields,
  relay: AuthorityRelay,
  rootKey: string
): Promise<{ tx: L2Transaction; authenticator?: SignerAuthenticator }> {
  const { signatures, authenticator } = await popup.call('signL2Transaction', {
    transaction: unsignedL2Transaction(fields),
    chainId: relay.chainId,
    publicKey: rootKey
  });
  return { tx: { ...fields, signatures }, authenticator };
}

function postingMember(view: LiteAuthorityView, key: string): AuthorityKeyMemberView | undefined {
  const members = Object.hasOwn(view.roles, 'posting') ? view.roles.posting.members : [];
  return members.find(
    (member): member is AuthorityKeyMemberView => 'value' in member && member.value === key
  );
}

const isDeviceMember = (member: AuthorityKeyMemberView | undefined): member is AuthorityKeyMemberView =>
  member?.meta?.kind === 'device';

/**
 * `view` without the well-formed posting key member `key` (as `isKeyMember` has it), the member the
 * edit itself replaces or removes; a member of any other shape stays, for the vouch to refuse.
 */
const withoutPostingKey = (view: LiteAuthorityView, key: string): LiteAuthorityView => ({
  ...view,
  roles: {
    ...view.roles,
    posting: {
      ...view.roles.posting,
      members: view.roles.posting.members.filter((member) => !isKeyMember(member) || member.value !== key)
    }
  }
});

function withoutSigner(value: JcsValue): JcsValue {
  if (Array.isArray(value)) return value.map(withoutSigner);
  if (value === null || typeof value !== 'object') return value;
  return withoutSignerFields(value);
}

function withoutSignerFields(value: JcsObject): JcsObject {
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) => (key === 'signer' ? [] : [[key, withoutSigner(field)]]))
  );
}

/** `fields` with no `meta.signer` on any member: the guest chose not to put the signer origin on chain. */
const withoutSignerMeta = (fields: L2SignedFields): L2SignedFields => ({
  ...fields,
  operations: fields.operations.map((op) => ({ ...op, args: withoutSignerFields(op.args) }))
});

const isJcsObject = (value: JcsValue | undefined): value is JcsObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `fields` with `extra` merged into the `meta` of the `key_auths` member `key` of each authority op. */
function withMemberMeta(fields: L2SignedFields, key: string, extra: JcsObject): L2SignedFields {
  const annotate = (member: JcsValue): JcsValue => {
    if (!isJcsObject(member) || !isJcsObject(member.member) || member.member.value !== key) return member;
    const meta = isJcsObject(member.meta) ? member.meta : {};
    return { ...member, meta: { ...meta, ...extra } };
  };
  return {
    ...fields,
    operations: fields.operations.map((op) => {
      const authority = op.args.authority;
      if (!isJcsObject(authority) || !Array.isArray(authority.key_auths)) return op;
      const keyAuths = authority.key_auths.map(annotate);
      return { ...op, args: { ...op.args, authority: { ...authority, key_auths: keyAuths } } };
    })
  };
}

/** `fields` with the public part of the signer's report on `root` as the root member's `meta.authenticator`. */
function withAuthenticatorMeta(fields: L2SignedFields, root: PasskeyRootKey): L2SignedFields {
  const authenticator = authenticatorMeta(root.authenticator);
  return authenticator ? withMemberMeta(fields, root.key, { authenticator }) : fields;
}

const deviceMeta = (label: string, signer: string | undefined): MemberMeta => ({
  kind: 'device',
  ...(label ? { label } : {}),
  ...(signer ? { signer } : {})
});

/** The passkey that becomes the root: its owner key, its signer, and what the signer reports it is. */
export type PasskeyRootKey = { key: string; signer: string; authenticator?: SignerAuthenticator };

/** Asks the signer in `popup` for its owner key (account 0): the root key `secureLiteAccount` enrols. */
export async function readPasskeyRootKey(popup: SignerPopup): Promise<PasskeyRootKey> {
  const { keys, authenticator } = await popup.call('getPublicKeys', {
    roles: [SIGNER_ROLES.owner],
    account: 0
  });
  const key = keys.find((item) => item.role === SIGNER_ROLES.owner)?.publicKey;
  if (!key) throw new SignerError('internal', 'the signer returned no owner key');
  return { key, signer: popup.origin, ...(authenticator ? { authenticator } : {}) };
}

export type SecureParams = {
  identity: StoredLiteIdentity;
  /** The passkey read by `readPasskeyRootKey`. */
  root: PasskeyRootKey;
  /**
   * Whether the signer origin and the signer's authenticator report go into the members' `meta`
   * (the origin is remembered locally either way).
   */
  recordSigner: boolean;
  /** This browser's key's label. */
  label: string;
  /** The passkey's label, recorded on the root member. */
  passkeyLabel: string;
  /** The other devices the user saw and approved keeping, with the expiry they were shown. */
  approvedDevices?: readonly ApprovedDevice[];
  relay: AuthorityRelay;
  /** Where the head block time (the browser's API nodes) and the enrolment (the app's server) are looked up on L1 unless given. */
  l1Reads?: L1Reads;
  nowMs?: number;
  /** How the gateway's read after the enrolment waits between reads. */
  wait?: typeof sleep;
};

/**
 * Secures the unsecured lite account `identity`: the passkey's owner key `root` becomes the root.
 * Signed by the browser's owner key, two edits: this browser's posting key restated with a
 * `DEVICE_LIFETIME_DAYS` expiry and `kind: device` meta, then the owner as the root (`enrollRoot`)
 * labelled `passkeyLabel`. Each is relayed and confirmed before the next; a device edit already on
 * chain is skipped, so a retry resumes. The enrolment is relayed every time, whatever the read says,
 * and must show up on L1 through `l1Reads` (`confirmIncludedOnL1`, under the pinned app id);
 * otherwise this rejects and the owner key stays. Both edits expire 10 minutes after the head block
 * time `l1Reads` give, read once before the first authority read, not the local clock's: lite_account records an edit whose expiration is more
 * than an hour past its block time `expired`. Once it has, the gateway's read is waited for but
 * not required: lite_account applies the edit so included, a lagging read changes nothing. A
 * gateway naming another chain or app than the pinned ones is refused first
 * (`refuseForeignGateway`). Each read signed over is vouched for first: its
 * owner members only the browser's owner key and `root`; this browser's posting key, once the device
 * edit set it, only with the expiry it was given, and a device key a retry resumes from only with an
 * expiry within `DEVICE_LIFETIME_DAYS`. Resolves with the identity to store:
 * without the owner key (taken out of Safe Storage too, where the identity's keys are).
 */
export async function secureLiteAccount({
  identity,
  root,
  recordSigner,
  label,
  passkeyLabel,
  approvedDevices,
  relay,
  l1Reads,
  nowMs = Date.now(),
  wait = sleep
}: SecureParams): Promise<StoredLiteIdentity> {
  refuseForeignGateway(relay);
  const { name, postingPublicKey } = identity;
  const keys = await openLiteKeyStore(identity, relay.chainId);
  if (!keys.publicKeys.owner)
    throw new LiteAuthorityError('not_owner', `this browser does not hold the owner key of ${name}`);
  const reads = l1Reads ?? (await appL1Reads());
  const rootKey = root.key;
  const signer = recordSigner ? root.signer : undefined;
  const expires = chainTimeAfterDays(DEVICE_LIFETIME_DAYS, nowMs);
  const vouched = identityKeys(identity, rootKey);
  const options = await chainTxOptions(relay, reads);
  let current = vouchedView(await fetchLiteAuthority(name), vouched, approvedDevices);
  const resumed = postingMember(current, postingPublicKey);

  if (isDeviceMember(resumed)) {
    if (!withinDeviceLifetime(resumed.expires, nowMs)) throw unexpectedMember(current, postingPublicKey);
  } else {
    const fields = addDevice({
      name,
      current: withoutPostingKey(current, postingPublicKey),
      deviceKey: postingPublicKey,
      expires,
      meta: deviceMeta(label, signer),
      ...options
    });
    const added = await relayAndWait(name, await keys.sign('owner', fields), (view) =>
      isDeviceMember(postingMember(view, postingPublicKey))
    );
    current = vouchedView(added, { ...vouched, postingExpires: expires }, approvedDevices);
  }
  const deviceExpires = postingMember(current, postingPublicKey)?.expires ?? expires;

  const enrolled = enrollRoot({
    name,
    current,
    rootKey: { key: rootKey, signer: root.signer, ...(passkeyLabel ? { label: passkeyLabel } : {}) },
    ...options
  });
  const tx = await keys.sign('owner', recordSigner ? withAuthenticatorMeta(enrolled, root) : withoutSignerMeta(enrolled));
  const { trx_id: trxId } = await relayL2(liteGatewayEndpoint(), tx);
  await confirmIncludedOnL1(reads, trxId, tx, relay.accountApp);
  await waitUntilApplied(name, (view) => passkeyRoot(view)?.key === rootKey, wait).catch((error: unknown) => {
    // L1 already carries the enrolment: the gateway's read lagging behind is no reason to keep an
    // owner key that no longer signs, and a retry would only be refused
    if (!(error instanceof LiteAuthorityError && error.code === 'not_applied')) throw error;
  });
  // The owner key in Safe Storage no longer signs for the account: the passkey root does
  if (liteKeyStoreKind(identity) === 'safe-storage') {
    const [{ browserLiteWallet }, { dropWalletKey }] = await Promise.all([import('./lite-wallet-browser'), import('./lite-wallet')]);
    await dropWalletKey(identity, 'owner', await browserLiteWallet.client());
  }
  return securedIdentity(identity, rootKey, root.signer, deviceExpires);
}

export type SignInParams = {
  name: string;
  /** The authority read that found the account's passkey root. */
  current: LiteAuthorityView;
  popup: SignerPopup;
  label: string;
  /** The account's devices the user saw and approved keeping, with the expiry they were shown. */
  approvedDevices?: readonly ApprovedDevice[];
  relay: AuthorityRelay;
  /** Where the head block time the edit's expiration counts from is read: the browser's API nodes unless given. */
  l1Reads?: L1Reads;
  nowMs?: number;
};

/**
 * Signs this browser in to the secured lite account `name`: a fresh posting key, added by the root
 * (signed in the signer) with a `DEVICE_LIFETIME_DAYS` expiry and `kind: device` meta; the owner
 * members are left as they are. `current` is vouched for first: its owner members only the root,
 * which the signer proves it holds by signing. Resolves once the key is a posting member, with the identity to
 * store (the owner key never exists here) and what the signer reports signed.
 */
export async function signInOnDevice({
  name,
  current,
  popup,
  label,
  approvedDevices,
  relay,
  l1Reads,
  nowMs = Date.now()
}: SignInParams): Promise<{ identity: StoredLiteIdentity; authenticator?: SignerAuthenticator }> {
  refuseForeignGateway(relay);
  const root = passkeyRoot(current);
  if (!root) throw new LiteAuthorityError('not_secured', `${name} has no passkey root`);
  const options = await chainTxOptions(relay, l1Reads);
  vouchedView(current, { owner: [root.key] }, approvedDevices);
  const posting = generateKeyPair();
  const deviceExpires = chainTimeAfterDays(DEVICE_LIFETIME_DAYS, nowMs);
  const fields = addDevice({
    name,
    current,
    deviceKey: posting.publicKey,
    expires: deviceExpires,
    meta: deviceMeta(label, popup.origin),
    ...options
  });
  const { tx, authenticator } = await signWithRoot(popup, fields, relay, root.key);
  await relayAndWait(name, tx, (view) => !!postingMember(view, posting.publicKey));
  const identity = signedInIdentity({
    name,
    rootKey: root.key,
    signer: popup.origin,
    postingWif: posting.wif,
    postingPublicKey: posting.publicKey,
    deviceExpires,
    nowMs
  });
  return { identity, ...(authenticator ? { authenticator } : {}) };
}

/**
 * Signs this browser out of its secured lite account: its posting key removes itself, the edit's
 * expiration counted from the head block time `l1Reads` (the browser's API nodes unless given) name.
 * Resolves once it is gone (or already was).
 */
export async function signOutDevice(identity: StoredLiteIdentity, relay: AuthorityRelay, l1Reads?: L1Reads): Promise<void> {
  refuseForeignGateway(relay);
  const { name, postingPublicKey } = identity;
  const options = await chainTxOptions(relay, l1Reads);
  const current = await fetchLiteAuthority(name);
  if (!postingMember(current, postingPublicKey)) return;
  const fields = removeDevice({ name, current, deviceKey: postingPublicKey, ...options });
  const keys = await openLiteKeyStore(identity, relay.chainId);
  await relayAndWait(name, await keys.sign('posting', fields), (view) => !postingMember(view, postingPublicKey));
}

export type RootEditParams = {
  identity: StoredLiteIdentity;
  deviceKey: string;
  popup: SignerPopup;
  /** The other devices the edit keeps, which the user saw and approved, with the expiry they were shown. */
  approvedDevices?: readonly ApprovedDevice[];
  relay: AuthorityRelay;
  /** Where the head block time the edit's expiration counts from is read: the browser's API nodes unless given. */
  l1Reads?: L1Reads;
  nowMs?: number;
};

/**
 * The authority read of the secured `identity` and its root, once vouched for: its owner the stored
 * root alone, this browser's posting key only with the stored `deviceExpires` (or the pending
 * renewal's `pendingDeviceExpires`); `deviceKey`, which
 * the edit removes, is not vouched for when it is a well-formed key member (any other member holding
 * it is refused).
 */
async function rootEditView(
  identity: StoredLiteIdentity,
  approvedDevices?: readonly ApprovedDevice[],
  deviceKey?: string
) {
  const current = await fetchLiteAuthority(identity.name);
  const restated = deviceKey ? withoutPostingKey(current, deviceKey) : current;
  vouchedView(restated, identityKeys(identity), approvedDevices);
  const root = passkeyRoot(current);
  if (!root) throw new LiteAuthorityError('not_secured', `${identity.name} has no passkey root`);
  return { current, rootKey: root.key };
}

/** Removes the posting key `deviceKey` (another device) with the root, signed in the signer. */
export async function removeDeviceWithRoot({
  identity,
  deviceKey,
  popup,
  approvedDevices,
  relay,
  l1Reads
}: RootEditParams): Promise<void> {
  refuseForeignGateway(relay);
  const options = await chainTxOptions(relay, l1Reads);
  const { current, rootKey } = await rootEditView(identity, approvedDevices, deviceKey);
  const fields = removeDevice({ name: identity.name, current, deviceKey, ...options });
  const { tx } = await signWithRoot(popup, fields, relay, rootKey);
  await relayAndWait(identity.name, tx, (view) => !postingMember(view, deviceKey));
}

export type RenewParams = RootEditParams & {
  /**
   * Called with the new `expires` once the renewal is signed, before it is relayed: the caller
   * remembers it as pending, since the renewal may land after `not_applied`.
   */
  onRelaying: (expires: string) => void;
};

/**
 * Extends the posting key `deviceKey` by `DEVICE_LIFETIME_DAYS` from now with the root; resolves with
 * the new `expires` once a read shows it.
 */
export async function renewDeviceWithRoot({
  identity,
  deviceKey,
  popup,
  approvedDevices,
  relay,
  l1Reads,
  onRelaying,
  nowMs = Date.now()
}: RenewParams): Promise<string> {
  refuseForeignGateway(relay);
  const options = await chainTxOptions(relay, l1Reads);
  const { current, rootKey } = await rootEditView(identity, approvedDevices);
  const expires = chainTimeAfterDays(DEVICE_LIFETIME_DAYS, nowMs);
  const fields = renewDevice({ name: identity.name, current, deviceKey, expires, ...options });
  const { tx } = await signWithRoot(popup, fields, relay, rootKey);
  onRelaying(expires);
  await relayAndWait(identity.name, tx, (view) => postingMember(view, deviceKey)?.expires === expires);
  return expires;
}
