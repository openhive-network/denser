import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  createLiteIdentity,
  type AuthorityKeyMemberView,
  type AuthorityMemberView,
  type L2Transaction,
  type LiteAuthorityView
} from '@hiveio/lite-account';
import type { SignerPopup } from '@smart-signer/lib/passkey/signer-client';

// Node resolves neither the tsconfig path aliases nor the repo's extensionless relative imports:
// point `@ui/…` and `@smart-signer/…` at the packages' TypeScript sources and give a relative
// import its `.ts`.
const PACKAGES = new URL('../../../../packages/', import.meta.url);
const ALIASES: [string, string][] = [
  ['@ui/', 'ui/'],
  ['@smart-signer/', 'smart-signer/']
];
registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = ALIASES.find(([prefix]) => specifier.startsWith(prefix));
    if (alias) return nextResolve(new URL(`${alias[1]}${specifier.slice(alias[0].length)}.ts`, PACKAGES).href, context);
    if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier) && context.parentURL) {
      const source = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  }
});

const { removeDeviceWithRoot, renewDeviceWithRoot, secureLiteAccount, signInOnDevice, signOutDevice } = await import(
  './lite-authority-flows.ts'
);
const { confirmIncludedOnL1 } = await import('./lite-l1-inclusion.ts');
const { LiteAuthorityError } = await import('./lite-authority-query.ts');
const { liteAuthorityErrorKey } = await import('./lite-authority-errors.ts');
const { SignerError } = await import('@smart-signer/lib/passkey/signer-client');
const { securedIdentity, storedFromCreated, withPendingRenewal } = await import('./lite-identity-record.ts');
type L1Block = import('./lite-l1-inclusion.ts').L1Block;
type L1Reads = import('./lite-l1-inclusion.ts').L1Reads;
type ApprovedDevice = import('./lite-authority-state.ts').ApprovedDevice;

const NAME = 'brave-otter-4823';
const SIGNER = 'https://signer.syncad.com';
const ROOT_KEY = 'STM7SzVBFaUpKFCgTruZig4UVdRGzurFLvnudxkQbhX1eFtoTEoDc';
const OTHER_KEY = 'STM67vr8aQPGrnXbeKNcMFSbLJBXWpTNbKJGhDEL7xRA1tRsKBtvV';
const INTRUDER_KEY = 'STM8m5UgaFAAYQRuaNejYdS8FVLVp9Ghm2D6b2gUMUddLUMBDx7ZZ';
/** The deployment's pinned chain and lite_account app. */
const PINS = { chainId: 'beeab0de00000000000000000000000000000000000000000000000000000000', accountApp: 'lite_account_test' };
const RELAY = { ...PINS, gateway: PINS };
/** Gateways whose `/info` names another lite_account app, or another chain, than the pinned ones. */
const FOREIGN_RELAYS = [
  { ...PINS, gateway: { ...PINS, accountApp: 'lite_account_x' } },
  { ...PINS, gateway: { ...PINS, chainId: '18dcf0a285365fc58b71f18b3d3fec954aa0c141c44e4e5cb4cf777b9eab274e' } }
];
const NOW = Date.parse('2026-12-08T12:00:00Z');

const unsecured = { ...storedFromCreated(createLiteIdentity(NAME, NOW)), registered: true };
const secured = securedIdentity(unsecured, ROOT_KEY, SIGNER, '2026-12-10T00:00:00');

const key = (value: string, extra: Partial<AuthorityKeyMemberView> = {}): AuthorityKeyMemberView => ({
  type: 'secp256k1',
  value,
  weight: 1,
  expires: null,
  meta: null,
  effective_until: null,
  active: true,
  ...extra
});
const ROOT = key(ROOT_KEY, { meta: { kind: 'passkey', signer: SIGNER } });
const HERE = key(unsecured.postingPublicKey, { expires: '2026-12-10T00:00:00', meta: { kind: 'device' } });
const OTHER = key(OTHER_KEY, { expires: '2027-01-10T00:00:00', meta: { kind: 'device', label: 'Firefox · Android' } });
/** OTHER as the user approved keeping it, with the expiry they were shown. */
const APPROVED_OTHER = { key: OTHER_KEY, expires: OTHER.expires };
const ATTACKER = { account: 'attacker', weight: 1, effective_until: null, active: true };
/** A member carrying both an account and a key: the package's builders refuse to restate it. */
const keyedAttacker = (value: string): AuthorityMemberView =>
  JSON.parse(JSON.stringify({ ...key(value), account: 'attacker' }));

const view = (owner: AuthorityMemberView[], posting: AuthorityMemberView[], threshold = 1): LiteAuthorityView => ({
  ok: true,
  name: NAME,
  roles: {
    owner: { weight_threshold: threshold, members: owner },
    posting: { weight_threshold: 1, members: posting }
  },
  head_block_time: '2026-12-08T12:00:00'
});

/**
 * The gateway's pass-through answering every authority read with `answer` and refusing every `/l2`
 * relay (so a flow that got that far stops there), recording what was relayed.
 */
function forgedGateway(answer: LiteAuthorityView) {
  const relayed: L2Transaction[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith(`/names/${NAME}/authority`)) return Response.json(answer);
    if (url.endsWith('/l2')) {
      relayed.push(JSON.parse(String(init?.body)).tx);
      return Response.json({ ok: false, error: 'unavailable' }, { status: 503 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return relayed;
}

/**
 * The gateway's pass-through answering every authority read with `answer` (or what it makes of the
 * number of relays so far) and taking every `/l2` relay as L1 transaction `trx-<n>`, whatever the
 * chain then does with it.
 */
function acceptingGateway(answer: LiteAuthorityView | ((relays: number) => LiteAuthorityView)) {
  const relayed: L2Transaction[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith(`/names/${NAME}/authority`))
      return Response.json(typeof answer === 'function' ? answer(relayed.length) : answer);
    if (url.endsWith('/l2')) {
      const { tx } = JSON.parse(String(init?.body));
      relayed.push(tx);
      return Response.json({ ok: true, trx_id: `trx-${relayed.length}`, gate: 'gate', app: tx.app }, { status: 202 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return relayed;
}

/** The head block time the API nodes name: NOW, whatever the local clock says. */
const HEAD_TIME = '2026-12-08T12:00:00';

/**
 * L1 reads finding every transaction irreversible in the block `block` makes of its id, with the head
 * block at `headTime`.
 */
const l1Reads = (block: (trxId: string) => L1Block, headTime: unknown = HEAD_TIME): L1Reads => ({
  getDynamicGlobalProperties: async () => ({ time: headTime as string }),
  findIrreversibleBlock: async ({ transaction_id }) => block(transaction_id)
});

/** The custom_json's broadcaster: the gate's posting authority unless given. */
type Broadcaster = { required_auths: string[]; required_posting_auths: string[] };
const GATE_POSTING: Broadcaster = { required_auths: [], required_posting_auths: ['gate'] };

/** A block at `timestamp` whose transaction `trxId` is the custom_json `json` under `app`. */
const customJsonBlock = (
  trxId: string,
  app: string,
  json: unknown,
  timestamp = '2026-12-08T12:00:03',
  broadcaster: Broadcaster = GATE_POSTING
): L1Block => ({
  timestamp,
  transaction_ids: [trxId],
  transactions: [
    {
      operations: [{ type: 'custom_json_operation', value: { ...broadcaster, id: app, json: JSON.stringify(json) } }]
    }
  ]
});

/** L1 reads naming the head block at HEAD_TIME, on which no block carries anything a flow relays. */
const headReads = () => l1Reads(() => customJsonBlock('trx-none', PINS.accountApp, {}));

/** A signer popup recording what it was asked to sign, then cancelled by the user. */
function signerPopup() {
  const signed: unknown[] = [];
  const popup: SignerPopup = {
    origin: SIGNER,
    call: async (method, params) => {
      signed.push({ method, params });
      throw new SignerError('cancelled', 'closed');
    },
    close: () => undefined
  };
  return { popup, signed };
}

/** A signer popup signing whatever it is asked to, with no signatures (the forged gateway checks none). */
function signingPopup(): SignerPopup {
  return {
    origin: SIGNER,
    call: async () => ({ signatures: [] }),
    close: () => undefined
  } as unknown as SignerPopup;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const gatewayMismatch = (error: unknown) => error instanceof LiteAuthorityError && error.code === 'gateway_mismatch';
const refusedNaming = (member: string) => (error: unknown) =>
  error instanceof LiteAuthorityError && error.code === 'unexpected_member' && error.member === member;
const cancelled = (error: unknown) => error instanceof SignerError && error.code === 'cancelled';

describe('a gateway naming another chain or lite_account app than the pinned ones', () => {
  it('is refused by securing, signing in, renewing, removing and signing out before anything is read, signed or relayed', async () => {
    for (const relay of FOREIGN_RELAYS) {
      const fetched: string[] = [];
      globalThis.fetch = async (input) => {
        fetched.push(String(input));
        throw new Error(`unexpected fetch ${String(input)}`);
      };
      const { popup, signed } = signerPopup();
      const root = { key: ROOT_KEY, signer: SIGNER };
      const secureParams = { identity: unsecured, root, recordSigner: true, label: 'Test', passkeyLabel: 'YubiKey', relay };
      const l1 = l1Reads(() => customJsonBlock('trx-1', PINS.accountApp, {}));
      await assert.rejects(secureLiteAccount({ ...secureParams, l1Reads: l1, nowMs: NOW }), gatewayMismatch);
      const current = view([ROOT], [OTHER]);
      const approvedDevices = [APPROVED_OTHER];
      await assert.rejects(signInOnDevice({ name: NAME, current, popup, label: 'Test', approvedDevices, relay }), gatewayMismatch);
      const rootEdit = { identity: secured, deviceKey: OTHER_KEY, popup, approvedDevices, relay };
      await assert.rejects(renewDeviceWithRoot({ ...rootEdit, onRelaying: () => {} }), gatewayMismatch);
      await assert.rejects(removeDeviceWithRoot(rootEdit), gatewayMismatch);
      await assert.rejects(signOutDevice(secured, relay), gatewayMismatch);
      assert.deepEqual(signed, []);
      assert.deepEqual(fetched, []);
    }
  });
});

describe('confirmIncludedOnL1', () => {
  const tx = (app: string): L2Transaction => ({
    app,
    version: 1,
    operations: [{ method: 'update_authority', args: { name: NAME, role: 'owner' } }],
    expiration: '2026-12-08T12:30:00',
    signatures: ['sig']
  });
  const notApplied = (error: unknown) => error instanceof LiteAuthorityError && error.code === 'not_applied';

  it('refuses an edit carried under the gateway\'s app id rather than the pinned one, even where the two agree', async () => {
    const foreign = tx('lite_account_x');
    let looked = 0;
    const reads: L1Reads = {
      findIrreversibleBlock: async () => {
        looked += 1;
        return customJsonBlock('trx-1', 'lite_account_x', foreign);
      },
      getDynamicGlobalProperties: async () => ({ time: HEAD_TIME })
    };
    await assert.rejects(confirmIncludedOnL1(reads, 'trx-1', foreign, PINS.accountApp), notApplied);
    assert.equal(looked, 0);
  });

  it('asks for the relayed transaction with the edit\'s expiration', async () => {
    const pinned = tx(PINS.accountApp);
    const asked: unknown[] = [];
    const reads: L1Reads = {
      findIrreversibleBlock: async (params) => {
        asked.push(params);
        return customJsonBlock(params.transaction_id, PINS.accountApp, pinned);
      },
      getDynamicGlobalProperties: async () => ({ time: HEAD_TIME })
    };
    await confirmIncludedOnL1(reads, 'trx-1', pinned, PINS.accountApp);
    assert.deepEqual(asked, [{ transaction_id: 'trx-1', expiration: pinned.expiration }]);
  });

  it('accepts the edit under the pinned app id whoever broadcast it, as lite_account applies it', async () => {
    const pinned = tx(PINS.accountApp);
    for (const broadcaster of [GATE_POSTING, { required_auths: ['anyone'], required_posting_auths: [] }]) {
      const reads = l1Reads((trxId) => customJsonBlock(trxId, PINS.accountApp, pinned, undefined, broadcaster));
      await confirmIncludedOnL1(reads, 'trx-1', pinned, PINS.accountApp);
    }
  });

  it('refuses an edit in a block more than an hour before its expiration, which lite_account records expired', async () => {
    const pinned = tx(PINS.accountApp);
    const early = l1Reads((trxId) => customJsonBlock(trxId, PINS.accountApp, pinned, '2026-12-08T11:29:59'));
    await assert.rejects(confirmIncludedOnL1(early, 'trx-1', pinned, PINS.accountApp), notApplied);
    const hourBefore = l1Reads((trxId) => customJsonBlock(trxId, PINS.accountApp, pinned, '2026-12-08T11:30:00'));
    await confirmIncludedOnL1(hourBefore, 'trx-1', pinned, PINS.accountApp);
  });

  it('refuses an edit in a block whose time does not parse, rather than skip the hour\'s bound', async () => {
    const pinned = tx(PINS.accountApp);
    for (const timestamp of ['', '2026-12-08T11:00:00Z']) {
      const unparseable = l1Reads((trxId) => customJsonBlock(trxId, PINS.accountApp, pinned, timestamp));
      await assert.rejects(confirmIncludedOnL1(unparseable, 'trx-1', pinned, PINS.accountApp), notApplied);
    }
  });
});

describe('renewDeviceWithRoot', () => {
  const renew = (approvedDevices?: ApprovedDevice[], identity = secured, popup = signerPopup().popup) => {
    const signed: unknown[] = [];
    const pending: string[] = [];
    const outcome = renewDeviceWithRoot({
      identity,
      deviceKey: identity.postingPublicKey,
      popup: {
        ...popup,
        call: (method, params) => {
          signed.push({ method, params });
          return popup.call(method, params);
        }
      },
      approvedDevices,
      relay: RELAY,
      onRelaying: (expires) => pending.push(expires),
      l1Reads: headReads(),
      nowMs: NOW
    });
    return { outcome, signed, pending };
  };
  /** The renewal's expiry: `DEVICE_LIFETIME_DAYS` after NOW. */
  const RENEWED = '2027-03-08T12:00:00';

  it('reports the renewal\'s expiry as pending before relaying it, and resolves with it once a read shows it', async () => {
    const relayed = acceptingGateway((relays) => view([ROOT], [relays === 0 ? HERE : { ...HERE, expires: RENEWED }]));
    const gateway = globalThis.fetch;
    let pendingAtRelay: string[] = [];
    globalThis.fetch = async (input, init) => {
      if (String(input).endsWith('/l2')) pendingAtRelay = [...pending];
      return gateway(input, init);
    };
    const { outcome, pending } = renew(undefined, secured, signingPopup());
    assert.equal(await outcome, RENEWED);
    assert.deepEqual(pendingAtRelay, [RENEWED]);
    assert.equal(relayed.length, 1);
  });

  it('vouches for this device\'s key at a pending renewal\'s expiry, as at the stored one', async () => {
    const landedLate = withPendingRenewal(secured, RENEWED);
    for (const expires of [RENEWED, HERE.expires]) {
      forgedGateway(view([ROOT], [{ ...HERE, expires }]));
      const { outcome, signed, pending } = renew(undefined, landedLate);
      await assert.rejects(outcome, cancelled);
      assert.equal(signed.length, 1);
      assert.deepEqual(pending, []);
    }
    forgedGateway(view([ROOT], [{ ...HERE, expires: '2027-06-08T12:00:00' }]));
    await assert.rejects(renew(undefined, landedLate).outcome, refusedNaming(secured.postingPublicKey));
  });

  it('refuses an owner account member, asking the root for nothing and relaying nothing', async () => {
    const relayed = forgedGateway(view([ROOT, ATTACKER], [HERE]));
    const { outcome, signed } = renew();
    await assert.rejects(outcome, refusedNaming('attacker'));
    assert.deepEqual(signed, []);
    assert.deepEqual(relayed, []);
  });

  it('refuses a weight threshold other than 1', async () => {
    forgedGateway(view([ROOT], [HERE], 2));
    const { outcome, signed } = renew();
    await assert.rejects(outcome, refusedNaming('owner weight_threshold 2'));
    assert.deepEqual(signed, []);
  });

  it('refuses another device the user did not approve, and asks the root once it is', async () => {
    forgedGateway(view([ROOT], [HERE, OTHER]));
    const unapproved = renew();
    await assert.rejects(unapproved.outcome, refusedNaming(OTHER_KEY));
    assert.deepEqual(unapproved.signed, []);

    const approved = renew([APPROVED_OTHER]);
    await assert.rejects(approved.outcome, cancelled);
    assert.equal(approved.signed.length, 1);
  });

  it('refuses this device\'s key with an expiry other than the stored one, asking the root for nothing', async () => {
    for (const expires of [null, '2027-03-08T12:00:00']) {
      const relayed = forgedGateway(view([ROOT], [{ ...HERE, expires }]));
      const { outcome, signed } = renew();
      await assert.rejects(outcome, refusedNaming(secured.postingPublicKey));
      assert.deepEqual(signed, []);
      assert.deepEqual(relayed, []);
    }
  });

  it('asks the root to sign a read of only this device and the root', async () => {
    forgedGateway(view([ROOT], [HERE]));
    const { outcome, signed } = renew();
    await assert.rejects(outcome, cancelled);
    assert.equal(signed.length, 1);
  });

  it('refuses an owner member with no value before an account member', async () => {
    const forged = view([], [HERE]);
    const { value: _value, ...valueless } = key(INTRUDER_KEY);
    forged.roles.owner.members = JSON.parse(JSON.stringify([ROOT, valueless, ATTACKER]));
    forgedGateway(forged);
    const { outcome, signed } = renew();
    await assert.rejects(outcome, refusedNaming('<malformed member>'));
    assert.deepEqual(signed, []);
  });

  it('refuses a posting member carrying both the renewed key and an account', async () => {
    const relayed = forgedGateway(view([ROOT], [HERE, keyedAttacker(secured.postingPublicKey)]));
    const { outcome, signed } = renew();
    await assert.rejects(outcome, refusedNaming('attacker'));
    assert.deepEqual(signed, []);
    assert.deepEqual(relayed, []);
  });
});

describe('removeDeviceWithRoot', () => {
  it('needs no approval of the device it removes, only of those it keeps', async () => {
    forgedGateway(view([ROOT], [HERE, OTHER]));
    const removing = signerPopup();
    const params = { identity: secured, deviceKey: OTHER_KEY, popup: removing.popup, relay: RELAY, l1Reads: headReads() };
    const outcome = removeDeviceWithRoot(params);
    await assert.rejects(outcome, cancelled);
    assert.equal(removing.signed.length, 1);
  });

  const remove = (answer: LiteAuthorityView, approvedDevices?: ApprovedDevice[]) => {
    const relayed = forgedGateway(answer);
    const { popup, signed } = signerPopup();
    const outcome = removeDeviceWithRoot({
      identity: secured,
      deviceKey: INTRUDER_KEY,
      popup,
      approvedDevices,
      relay: RELAY,
      l1Reads: headReads()
    });
    return { outcome, signed, relayed };
  };
  const REMOVED = key(INTRUDER_KEY, { meta: { kind: 'device' } });

  it('refuses a kept device whose expiry changed since the user approved it, signing nothing', async () => {
    const { outcome, signed, relayed } = remove(view([ROOT], [HERE, { ...OTHER, expires: null }, REMOVED]), [APPROVED_OTHER]);
    await assert.rejects(outcome, refusedNaming(OTHER_KEY));
    assert.deepEqual(signed, []);
    assert.deepEqual(relayed, []);
  });

  it('refuses this device\'s key with an expiry other than the stored one', async () => {
    const { outcome, signed } = remove(view([ROOT], [{ ...HERE, expires: null }, OTHER, REMOVED]), [APPROVED_OTHER]);
    await assert.rejects(outcome, refusedNaming(secured.postingPublicKey));
    assert.deepEqual(signed, []);
  });

  it('asks the root to sign a read whose kept devices carry the approved expiries', async () => {
    const { outcome, signed } = remove(view([ROOT], [HERE, OTHER, REMOVED]), [APPROVED_OTHER]);
    await assert.rejects(outcome, cancelled);
    assert.equal(signed.length, 1);
  });

  it('refuses a posting member that is not an object', async () => {
    const forged = view([ROOT], []);
    forged.roles.posting.members = JSON.parse('[null]');
    const relayed = forgedGateway(forged);
    const { popup, signed } = signerPopup();
    const outcome = removeDeviceWithRoot({ identity: secured, deviceKey: OTHER_KEY, popup, relay: RELAY, l1Reads: headReads() });
    await assert.rejects(outcome, (error) => error instanceof LiteAuthorityError && error.code === 'unavailable');
    assert.deepEqual(signed, []);
    assert.deepEqual(relayed, []);
  });

  it('refuses an unknown owner key', async () => {
    forgedGateway(view([ROOT, key(INTRUDER_KEY)], [HERE, OTHER]));
    const { popup, signed } = signerPopup();
    const outcome = removeDeviceWithRoot({ identity: secured, deviceKey: OTHER_KEY, popup, relay: RELAY, l1Reads: headReads() });
    await assert.rejects(outcome, refusedNaming(INTRUDER_KEY));
    assert.deepEqual(signed, []);
  });

  it('refuses a member carrying both the removed key and an account, rather than strip it with the device', async () => {
    const unknown = key(OTHER_KEY, { meta: { kind: 'device', label: 'Unknown device' } });
    const relayed = forgedGateway(view([ROOT], [HERE, unknown, keyedAttacker(OTHER_KEY)]));
    const { popup, signed } = signerPopup();
    const outcome = removeDeviceWithRoot({ identity: secured, deviceKey: OTHER_KEY, popup, relay: RELAY, l1Reads: headReads() });
    await assert.rejects(outcome, refusedNaming('attacker'));
    assert.deepEqual(signed, []);
    assert.deepEqual(relayed, []);
  });

  it('refuses a key member of another type holding the removed key', async () => {
    forgedGateway(view([ROOT], [HERE, key(OTHER_KEY, { type: 'ed25519', meta: { kind: 'device' } })]));
    const { popup, signed } = signerPopup();
    const outcome = removeDeviceWithRoot({ identity: secured, deviceKey: OTHER_KEY, popup, relay: RELAY, l1Reads: headReads() });
    await assert.rejects(outcome, refusedNaming(OTHER_KEY));
    assert.deepEqual(signed, []);
  });
});

describe('signInOnDevice', () => {
  const signIn = (current: LiteAuthorityView, approvedDevices?: ApprovedDevice[]) => {
    const { popup, signed } = signerPopup();
    const outcome = signInOnDevice({
      name: NAME,
      current,
      popup,
      label: 'Test',
      approvedDevices,
      relay: RELAY,
      l1Reads: headReads(),
      nowMs: NOW
    });
    return { outcome, signed };
  };

  it('refuses a posting account member before the root signs', async () => {
    const { outcome, signed } = signIn(view([ROOT], [OTHER, ATTACKER]), [APPROVED_OTHER]);
    await assert.rejects(outcome, refusedNaming('attacker'));
    assert.deepEqual(signed, []);
  });

  it('refuses a key member of another type before an account member', async () => {
    const forged = view([], [OTHER]);
    forged.roles.owner.members = JSON.parse(JSON.stringify([ROOT, key(INTRUDER_KEY, { type: 'ed25519' }), ATTACKER]));
    const { outcome, signed } = signIn(forged, [APPROVED_OTHER]);
    await assert.rejects(outcome, refusedNaming(INTRUDER_KEY));
    assert.deepEqual(signed, []);
  });

  it('refuses an approved device key that also carries an account', async () => {
    const { outcome, signed } = signIn(view([ROOT], [OTHER, keyedAttacker(OTHER_KEY)]), [APPROVED_OTHER]);
    await assert.rejects(outcome, refusedNaming('attacker'));
    assert.deepEqual(signed, []);
  });

  it('asks the root to sign once the account\'s devices are approved', async () => {
    const { outcome, signed } = signIn(view([ROOT], [OTHER]), [APPROVED_OTHER]);
    await assert.rejects(outcome, cancelled);
    assert.equal(signed.length, 1);
  });

  it('records the signer it signed with in the device meta, not the root\'s recorded origin', async () => {
    const forgedRoot = key(ROOT_KEY, { meta: { kind: 'passkey', signer: 'https://evil.example' } });
    for (const root of [ROOT, forgedRoot]) {
      const { outcome, signed } = signIn(view([root], [OTHER]), [APPROVED_OTHER]);
      await assert.rejects(outcome, cancelled);
      const transaction = JSON.stringify(signed);
      assert.ok(transaction.includes(SIGNER));
      assert.ok(!transaction.includes('evil.example'));
    }
  });
});

describe('secureLiteAccount', () => {
  const unsecuredPosting = key(unsecured.postingPublicKey);
  /** L1 reads on which no block carries anything this flow relays. */
  const nowhere = () => l1Reads(() => customJsonBlock('trx-none', RELAY.accountApp, {}));
  const secure = (reads: L1Reads = nowhere(), wait?: (ms: number) => Promise<void>) =>
    secureLiteAccount({
      identity: unsecured,
      root: { key: ROOT_KEY, signer: SIGNER },
      recordSigner: true,
      label: 'Test',
      passkeyLabel: 'YubiKey',
      relay: RELAY,
      l1Reads: reads,
      nowMs: NOW,
      wait
    });
  /** A read already showing the root enrolled, as a gateway answering "applied" has it. */
  const enrolledRead = () => view([key(unsecured.ownerPublicKey), ROOT], [HERE]);
  const notApplied = (error: unknown) => error instanceof LiteAuthorityError && error.code === 'not_applied';

  it('refuses an unknown second owner key before either edit', async () => {
    const relayed = forgedGateway(view([ROOT, key(INTRUDER_KEY)], [unsecuredPosting]));
    await assert.rejects(secure(), refusedNaming(INTRUDER_KEY));
    assert.deepEqual(relayed, []);
  });

  it('refuses an owner key member with a null value before an account member, signing and relaying nothing', async () => {
    const forged = view([ATTACKER], [key(unsecured.postingPublicKey, { meta: { kind: 'device' } })]);
    forged.roles.owner.members = JSON.parse(JSON.stringify([{ ...key(INTRUDER_KEY), value: null }, ATTACKER]));
    const relayed = forgedGateway(forged);
    await assert.rejects(secure(), refusedNaming('<malformed member>'));
    assert.deepEqual(relayed, []);
  });

  it('refuses this browser\'s posting key carrying an account before the device edit strips it', async () => {
    const forged = view([key(unsecured.ownerPublicKey)], [unsecuredPosting, keyedAttacker(unsecured.postingPublicKey)]);
    const relayed = forgedGateway(forged);
    await assert.rejects(secure(), refusedNaming('attacker'));
    assert.deepEqual(relayed, []);
  });

  it('signs the device edit with the owner key for a read of only its own keys', async () => {
    const relayed = forgedGateway(view([key(unsecured.ownerPublicKey)], [unsecuredPosting]));
    await assert.rejects(secure());
    assert.equal(relayed.length, 1);
    assert.equal(relayed[0].operations[0].args.role, 'posting');
  });

  it('refuses to resume from this browser\'s device key with no expiry or one beyond a device lifetime', async () => {
    for (const expires of [null, '2027-06-08T12:00:00']) {
      const relayed = forgedGateway(view([key(unsecured.ownerPublicKey)], [{ ...HERE, expires }]));
      await assert.rejects(secure(), refusedNaming(unsecured.postingPublicKey));
      assert.deepEqual(relayed, []);
    }
  });

  /** The device edit's expiry: `DEVICE_LIFETIME_DAYS` after NOW. */
  const DEVICE_EXPIRES = '2027-03-08T12:00:00';
  /** A gateway reading the unsecured account until the device edit is relayed, then `expires` on this browser's device key. */
  const deviceEditAnswering = (expires: string | null) =>
    acceptingGateway((relays) =>
      relays === 0
        ? view([key(unsecured.ownerPublicKey)], [unsecuredPosting])
        : view([key(unsecured.ownerPublicKey)], [{ ...HERE, expires }])
    );
  const elsewhere = () => l1Reads((trxId) => customJsonBlock(trxId, RELAY.accountApp, { another: 'transaction' }));

  it('refuses the enrolment once the read after the device edit gives its key another expiry', async () => {
    const relayed = deviceEditAnswering(null);
    await assert.rejects(secure(elsewhere()), refusedNaming(unsecured.postingPublicKey));
    assert.equal(relayed.length, 1);
    assert.equal(relayed[0].operations[0].args.role, 'posting');
  });

  it('relays the enrolment once the read after the device edit shows the expiry it set', async () => {
    const relayed = deviceEditAnswering(DEVICE_EXPIRES);
    await assert.rejects(secure(elsewhere()), notApplied);
    assert.equal(relayed.length, 2);
    assert.equal(relayed[1].operations[0].args.role, 'owner');
  });

  it('relays the enrolment even when the read shows it, and rejects while no L1 block carries it', async () => {
    const relayed = acceptingGateway(enrolledRead());
    const elsewhere = l1Reads((trxId) => customJsonBlock(trxId, RELAY.accountApp, { another: 'transaction' }));
    await assert.rejects(secure(elsewhere), notApplied);
    assert.equal(relayed.length, 1);
    assert.equal(relayed[0].operations[0].args.role, 'owner');
  });

  it('rejects an enrolment found on L1 under another app or in another transaction', async () => {
    const relayed = acceptingGateway(enrolledRead());
    await assert.rejects(secure(l1Reads((trxId) => customJsonBlock(trxId, 'lite_posts_test', relayed[0]))), notApplied);
    await assert.rejects(secure(l1Reads(() => customJsonBlock('trx-other', RELAY.accountApp, relayed[1]))), notApplied);
  });

  it('rejects an enrolment included only after it expired', async () => {
    const relayed = acceptingGateway(enrolledRead());
    const late = l1Reads((trxId) => customJsonBlock(trxId, RELAY.accountApp, relayed[0], '2027-01-01T00:00:00'));
    await assert.rejects(secure(late), notApplied);
  });

  it('rejects an enrolment in a block more than an hour before its expiration, which lite_account records expired', async () => {
    const relayed = acceptingGateway(enrolledRead());
    const early = l1Reads((trxId) => customJsonBlock(trxId, RELAY.accountApp, relayed[0], '2026-12-08T11:00:00'));
    await assert.rejects(secure(early), notApplied);
  });

  it('builds both edits\' expiration from the head block time, not the local clock', async () => {
    for (const headTime of ['2026-12-08T12:00:00', '2031-05-01T08:30:00']) {
      const relayed = deviceEditAnswering(DEVICE_EXPIRES);
      const reads = l1Reads((trxId) => customJsonBlock(trxId, RELAY.accountApp, { another: 'transaction' }), headTime);
      await assert.rejects(secure(reads), notApplied);
      const expected = new Date(Date.parse(`${headTime}Z`) + 10 * 60 * 1000).toISOString().slice(0, 19);
      assert.deepEqual(relayed.map((tx) => tx.expiration), [expected, expected]);
    }
  });

  it('signs and relays nothing while the API node names no head block time', async () => {
    for (const headTime of [null, 'soon']) {
      const relayed = acceptingGateway(view([key(unsecured.ownerPublicKey)], [unsecuredPosting]));
      const reads = l1Reads(() => customJsonBlock('trx-none', RELAY.accountApp, {}), headTime);
      await assert.rejects(secure(reads), (error: unknown) => error instanceof LiteAuthorityError && error.code === 'unavailable');
      assert.deepEqual(relayed, []);
    }
  });

  it('keeps the owner key when the enrolment is on L1 only under the app id a gateway named, not the pinned one', async () => {
    const relayed = acceptingGateway(enrolledRead());
    const forged = l1Reads((trxId) => customJsonBlock(trxId, 'lite_account_x', relayed[Number(trxId.slice(4)) - 1]));
    await assert.rejects(secure(forged), notApplied);
    assert.equal(relayed[0].app, PINS.accountApp);
  });

  it('stores the secured identity without the owner key once L1 carries the enrolment, though the gateway\'s read never shows it', async () => {
    // This browser's device edit is already on chain, and no read ever shows the root
    const relayed = acceptingGateway(view([key(unsecured.ownerPublicKey)], [HERE]));
    const onChain = l1Reads((trxId) => customJsonBlock(trxId, RELAY.accountApp, relayed[Number(trxId.slice(4)) - 1]));
    const waits: number[] = [];
    const stored = await secure(onChain, async (ms) => {
      waits.push(ms);
    });
    assert.equal(relayed.length, 1);
    assert.equal(relayed[0].operations[0].args.role, 'owner');
    assert.ok(waits.length > 1);
    assert.equal(stored.secured, true);
    assert.equal(stored.ownerPublicKey, ROOT_KEY);
    assert.equal(stored.ownerWif, undefined);
  });

  it('drops the owner key once an irreversible block carries the enrolment and the read shows it', async () => {
    const relayed = acceptingGateway(enrolledRead());
    const onChain = l1Reads((trxId) => customJsonBlock(trxId, RELAY.accountApp, relayed[Number(trxId.slice(4)) - 1]));
    const stored = await secure(onChain);
    assert.equal(stored.secured, true);
    assert.equal(stored.ownerPublicKey, ROOT_KEY);
    assert.equal(stored.ownerWif, undefined);
  });
});

describe('signOutDevice', () => {
  it('relays nothing and fails with the unavailable text when the read holds a member with both a key and an account', async () => {
    const relayed = forgedGateway(view([ROOT], [HERE, keyedAttacker(OTHER_KEY)]));
    const error = await signOutDevice(secured, RELAY, headReads()).then(
      () => assert.fail('the sign-out resolved'),
      (rejection: unknown) => rejection
    );
    assert.equal(liteAuthorityErrorKey(error), 'lite_account.authority_errors.unavailable');
    assert.deepEqual(relayed, []);
  });
});

describe('with the local clock an hour ahead of the chain head', () => {
  /** What lite_account accepts for an edit in a block at HEAD_TIME: 10 minutes after it. */
  const IN_WINDOW = '2026-12-08T12:10:00';
  const askedExpiration = (signed: unknown[]) =>
    (signed[0] as { params: { transaction: L2Transaction } }).params.transaction.expiration;

  afterEach(() => mock.timers.reset());
  const shiftClock = () => mock.timers.enable({ apis: ['Date'], now: Date.parse(`${HEAD_TIME}Z`) + 60 * 60 * 1000 });

  it('has the root sign the sign-in, renewal and removal expiring 10 minutes after the head block time', async () => {
    shiftClock();
    const signIn = signerPopup();
    const current = view([ROOT], [OTHER]);
    const approvedDevices = [APPROVED_OTHER];
    const relay = RELAY;
    await assert.rejects(
      signInOnDevice({ name: NAME, current, popup: signIn.popup, label: 'Test', approvedDevices, relay, l1Reads: headReads() }),
      cancelled
    );
    forgedGateway(view([ROOT], [HERE, OTHER]));
    const renewing = signerPopup();
    const rootEdit = { identity: secured, approvedDevices, relay, l1Reads: headReads() };
    await assert.rejects(
      renewDeviceWithRoot({ ...rootEdit, deviceKey: secured.postingPublicKey, popup: renewing.popup, onRelaying: () => {} }),
      cancelled
    );
    const removing = signerPopup();
    await assert.rejects(removeDeviceWithRoot({ ...rootEdit, deviceKey: OTHER_KEY, popup: removing.popup }), cancelled);
    assert.deepEqual([signIn, renewing, removing].map(({ signed }) => askedExpiration(signed)), [IN_WINDOW, IN_WINDOW, IN_WINDOW]);
  });

  it('relays the sign-out expiring 10 minutes after the head block time', async () => {
    shiftClock();
    const relayed = forgedGateway(view([ROOT], [HERE]));
    await assert.rejects(signOutDevice(secured, RELAY, headReads()));
    assert.deepEqual(relayed.map((tx) => tx.expiration), [IN_WINDOW]);
  });
});
