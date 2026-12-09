import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  createLiteIdentity,
  generateKeyPair,
  l2Digest,
  recoverPublicKey,
  signL2Transaction,
  type L2SignedFields,
  type L2Transaction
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

const { accountHasKeys, graduateLiteAccount, graduationOwnerSigner, GRADUATION_ROLES, LiteGraduationError, retryLiteLink } =
  await import('./lite-graduation.ts');
const { LiteGraduateRefusal, postGraduate } = await import('./lite-graduation-gateway.ts');
const { securedIdentity, storedFromCreated } = await import('./lite-identity-record.ts');
const { liteKeyStore } = await import('./lite-key-store.ts');

type GraduateRequest = { tx: L2Transaction };

const NAME = 'brave-otter-482';
const ACCOUNT = 'brave-otter';
const SIGNER = 'https://signer.example';
const PINS = { chainId: 'beeab0de00000000000000000000000000000000000000000000000000000000', accountApp: 'lite_account_test' };
const RELAY = { ...PINS, gateway: PINS };
const identity = { ...storedFromCreated(createLiteIdentity(NAME)), registered: true };
const ownerKeys = liteKeyStore(identity, RELAY.chainId);
const root = generateKeyPair();
const secured = securedIdentity(identity, root.publicKey, SIGNER, '2027-01-01T00:00:00');
const KEYS = {
  owner: root.publicKey,
  active: 'STM8m5UgaFAAYQRuaNejYdS8FVLVp9Ghm2D6b2gUMUddLUMBDx7ZZ',
  posting: 'STM7SzVBFaUpKFCgTruZig4UVdRGzurFLvnudxkQbhX1eFtoTEoDc',
  memo: 'STM67vr8aQPGrnXbeKNcMFSbLJBXWpTNbKJGhDEL7xRA1tRsKBtvV'
};
const signerKeys = (roles: (keyof typeof KEYS)[] = ['owner', 'active', 'posting', 'memo']) =>
  roles.map((role) => ({ role: GRADUATION_ROLES[role], publicKey: KEYS[role] }));

const authority = (key: string) => ({ weight_threshold: 1, account_auths: [], key_auths: [[key, 1]] });
/** The chain's `find_accounts` entry of `name` created with `keys`. */
const chainAccount = (keys: typeof KEYS, name = ACCOUNT) => ({
  name,
  owner: authority(keys.owner),
  active: authority(keys.active),
  posting: authority(keys.posting),
  memo_key: keys.memo
});

/**
 * A gateway answering `/graduate` with `answer` (or refusing with `refuse`), recording what it was
 * sent; the chain shows `onChain` from the `shownAfter`-th read on; its graduation read names the
 * account linked from the `linkedAfter`-th read on.
 */
function fakeGateway({
  answer = { link_trx_id: 'b'.repeat(40) as string | null },
  refuse,
  onChain = chainAccount(KEYS) as unknown,
  shownAfter = 1,
  linkedAfter = 1
}: {
  answer?: { link_trx_id: string | null; keys?: typeof KEYS };
  refuse?: Error;
  onChain?: unknown;
  shownAfter?: number;
  linkedAfter?: number;
} = {}) {
  const graduated: GraduateRequest[] = [];
  const relayed: L2Transaction[] = [];
  let reads = 0;
  let accountReads = 0;
  const gateway = {
    graduate: async (request: GraduateRequest) => {
      graduated.push(request);
      if (refuse) throw refuse;
      const account = String(request.tx.operations[0].args.account);
      return { account, ...answer };
    },
    relayLink: async (tx: L2Transaction) => {
      relayed.push(tx);
      return { ok: true, trx_id: 'c'.repeat(40) };
    },
    linkedAccount: async () => (++reads >= linkedAfter ? ACCOUNT : null),
    findAccount: async () => (++accountReads >= shownAfter ? onChain : null)
  };
  return { gateway, graduated, relayed, reads: () => reads, accountReads: () => accountReads };
}

const noWait = async () => undefined;

/** The head block time the API nodes name, whatever the local clock says. */
const HEAD_TIME = '2026-12-08T12:00:00';
/** L1 reads naming only the head block time (the graduation looks up nothing else on L1). */
const headReads = {
  getDynamicGlobalProperties: async () => ({ time: HEAD_TIME }),
  findTransaction: () => Promise.reject(new Error('unexpected find_transaction')),
  getBlock: () => Promise.reject(new Error('unexpected get_block'))
};

/** A signer popup whose passkey root signs with `root`'s key, recording what it was asked. */
function rootPopup() {
  const asked: { method: string; params: unknown }[] = [];
  const popup: SignerPopup = {
    origin: SIGNER,
    call: (async (method: string, params: { transaction: L2Transaction; chainId: string; publicKey: string }) => {
      asked.push({ method, params });
      const { signatures: _none, ...fields } = params.transaction;
      return { signatures: signL2Transaction(fields, params.chainId, [root.wif]).signatures };
    }) as SignerPopup['call'],
    close: () => undefined
  };
  return { popup, asked };
}

/** The owner signer of the unsecured `identity`: the owner key it holds. */
const keyOwner = () => graduationOwnerSigner(identity, RELAY, rootPopup().popup, async () => ownerKeys);

function run(
  gateway: ReturnType<typeof fakeGateway>['gateway'],
  { readKeys = async () => signerKeys(), signOwner = keyOwner() } = {}
) {
  const steps: string[] = [];
  const created: string[] = [];
  const outcome = graduateLiteAccount({
    identity,
    account: ACCOUNT,
    readKeys,
    signOwner,
    relay: RELAY,
    onStep: (step) => steps.push(step),
    onCreated: (account) => created.push(account),
    gateway,
    l1Reads: headReads,
    wait: noWait
  });
  return { outcome, steps, created };
}

/** `key` alone signed `tx`, over its L2 digest on the relay's chain. */
function assertSignedBy(tx: L2Transaction, key: string) {
  const { signatures, ...fields } = tx;
  assert.equal(signatures.length, 1);
  assert.equal(recoverPublicKey(l2Digest(fields, RELAY.chainId), signatures[0]), key);
}

const LINK = [{ method: 'link', args: { name: NAME, account: ACCOUNT, keys: KEYS } }];
const mismatch = (error: unknown) =>
  error instanceof LiteGraduationError && error.code === 'keys_mismatch' && error.account === ACCOUNT;

describe('graduateLiteAccount', () => {
  it('sends only an owner-signed link carrying the signer\'s keys, reads the account back, then waits for the link', async () => {
    const fake = fakeGateway({ shownAfter: 2, linkedAfter: 2 });
    const { outcome, steps, created } = run(fake.gateway);
    assert.deepEqual(await outcome, { account: ACCOUNT, keys: KEYS, linked: true });
    assert.deepEqual(steps, ['keys', 'creating', 'linking']);
    assert.deepEqual(created, [ACCOUNT]);
    assert.equal(fake.graduated.length, 1);
    assert.deepEqual(Object.keys(fake.graduated[0]), ['tx']);
    const { tx } = fake.graduated[0];
    assert.equal(tx.app, RELAY.accountApp);
    assert.deepEqual(tx.operations, LINK);
    assertSignedBy(tx, identity.ownerPublicKey);
    assert.equal(fake.accountReads(), 2);
    assert.equal(fake.reads(), 2);
    assert.deepEqual(fake.relayed, []);
  });

  it('has the passkey root of a secured identity sign the link in the signer popup', async () => {
    const fake = fakeGateway();
    const { popup, asked } = rootPopup();
    const signOwner = graduationOwnerSigner(secured, RELAY, popup, () => Promise.reject(new Error('no key store')));
    assert.equal((await run(fake.gateway, { signOwner }).outcome).linked, true);
    assert.deepEqual(
      asked.map(({ method, params }) => [method, (params as { publicKey: string }).publicKey]),
      [['signL2Transaction', root.publicKey]]
    );
    assert.deepEqual(fake.graduated[0].tx.operations, LINK);
    assertSignedBy(fake.graduated[0].tx, root.publicKey);
  });

  for (const [what, onChain] of [
    ['another owner key', chainAccount({ ...KEYS, owner: KEYS.active })],
    ['another memo key', chainAccount({ ...KEYS, memo: KEYS.posting })],
    ['a second owner key', { ...chainAccount(KEYS), owner: { ...authority(KEYS.owner), key_auths: [[KEYS.owner, 1], [KEYS.active, 1]] } }],
    ['an account on its active authority', { ...chainAccount(KEYS), active: { ...authority(KEYS.active), account_auths: [['bob', 1]] } }],
    ['another name', chainAccount(KEYS, 'brave-otter-2')]
  ] as const) {
    it(`rejects with keys_mismatch and records nothing when the chain shows the account with ${what}`, async () => {
      const fake = fakeGateway({ onChain });
      const { outcome, steps, created } = run(fake.gateway);
      await assert.rejects(outcome, mismatch);
      assert.deepEqual(steps, ['keys', 'creating']);
      assert.deepEqual(created, []);
      assert.equal(fake.reads(), 0);
    });
  }

  it('rejects with keys_mismatch, without reading the chain, when the gateway repeats other keys', async () => {
    const fake = fakeGateway({ answer: { link_trx_id: 'b'.repeat(40), keys: { ...KEYS, posting: KEYS.memo } } });
    const { outcome, created } = run(fake.gateway);
    await assert.rejects(outcome, mismatch);
    assert.deepEqual(created, []);
    assert.equal(fake.accountReads(), 0);
  });

  it('reads a missing account a bounded number of times, then rejects with keys_mismatch', async () => {
    const fake = fakeGateway({ shownAfter: Infinity });
    const { outcome, created } = run(fake.gateway);
    await assert.rejects(outcome, mismatch);
    assert.deepEqual(created, []);
    assert.ok(fake.accountReads() > 1 && fake.accountReads() < 10, `read ${fake.accountReads()} times`);
  });

  it('ends unlinked, without reading the link, when the gateway created the account but its link failed', async () => {
    const fake = fakeGateway({ answer: { link_trx_id: null } });
    const { outcome, created } = run(fake.gateway);
    assert.deepEqual(await outcome, { account: ACCOUNT, keys: KEYS, linked: false });
    assert.deepEqual(created, [ACCOUNT]);
    assert.equal(fake.reads(), 0);
  });

  it('ends unlinked when the link never shows up', async () => {
    const fake = fakeGateway({ linkedAfter: Infinity });
    assert.equal((await run(fake.gateway).outcome).linked, false);
  });

  for (const code of ['name_taken', 'daily_cap', 'graduation_disabled', 'creator_balance', 'not_eligible']) {
    it(`rejects with the gateway's ${code}, and nothing is recorded as created`, async () => {
      const fake = fakeGateway({ refuse: new LiteGraduateRefusal(code, code) });
      const { outcome, steps, created } = run(fake.gateway);
      await assert.rejects(outcome, (error: unknown) => error instanceof LiteGraduateRefusal && error.code === code);
      assert.deepEqual(steps, ['keys', 'creating']);
      assert.deepEqual(created, []);
      assert.equal(fake.accountReads(), 0);
    });
  }

  it('rejects before asking the gateway when the signer leaves a role out', async () => {
    const fake = fakeGateway();
    const { outcome } = run(fake.gateway, { readKeys: async () => signerKeys(['owner', 'active', 'posting']) });
    await assert.rejects(outcome, (error: unknown) => error instanceof LiteGraduationError && error.code === 'signer_keys');
    assert.deepEqual(fake.graduated, []);
  });

  it('rejects with the signer\'s failure before asking the gateway', async () => {
    const fake = fakeGateway();
    const cancelled = Object.assign(new Error('closed'), { code: 'cancelled' });
    await assert.rejects(run(fake.gateway, { readKeys: () => Promise.reject(cancelled) }).outcome, cancelled);
    assert.deepEqual(fake.graduated, []);
  });
});

describe('a gateway naming another chain or lite_account app than the pinned ones', () => {
  const foreign = [
    { ...PINS, gateway: { ...PINS, accountApp: 'lite_account_x' } },
    { ...PINS, gateway: { ...PINS, chainId: '18dcf0a285365fc58b71f18b3d3fec954aa0c141c44e4e5cb4cf777b9eab274e' } }
  ];
  const gatewayMismatch = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'gateway_mismatch';

  it('is refused by graduating and by retrying the link before the signer is asked or anything is signed or sent', async () => {
    for (const relay of foreign) {
      const fake = fakeGateway();
      const asked: string[] = [];
      const readKeys = async () => {
        asked.push('keys');
        return signerKeys();
      };
      const signOwner = async (fields: Parameters<ReturnType<typeof keyOwner>>[0]) => {
        asked.push('sign');
        return keyOwner()(fields);
      };
      const common = { identity, account: ACCOUNT, readKeys, signOwner, relay, onCreated: () => undefined, gateway: fake.gateway, wait: noWait };
      await assert.rejects(graduateLiteAccount({ ...common, onStep: () => undefined }), gatewayMismatch);
      await assert.rejects(retryLiteLink(common), gatewayMismatch);
      assert.deepEqual(asked, []);
      assert.deepEqual(fake.graduated, []);
      assert.deepEqual(fake.relayed, []);
      assert.equal(fake.accountReads(), 0);
    }
  });
});

const retry = (gateway: ReturnType<typeof fakeGateway>['gateway'], signOwner = keyOwner()) => {
  const created: string[] = [];
  const outcome = retryLiteLink({
    identity,
    account: ACCOUNT,
    readKeys: async () => signerKeys(),
    signOwner,
    relay: RELAY,
    onCreated: (account) => created.push(account),
    gateway,
    l1Reads: headReads,
    wait: noWait
  });
  return { outcome, created };
};

describe('retryLiteLink', () => {
  it('relays a freshly owner-signed link with the keys through /l2 once the account shows them, and waits for it', async () => {
    const fake = fakeGateway({ linkedAfter: 1 });
    const { outcome, created } = retry(fake.gateway);
    assert.equal(await outcome, true);
    assert.deepEqual(created, [ACCOUNT]);
    assert.equal(fake.relayed.length, 1);
    assert.deepEqual(fake.relayed[0].operations, LINK);
    assertSignedBy(fake.relayed[0], identity.ownerPublicKey);
    assert.deepEqual(fake.graduated, []);
  });

  it('relays nothing and records nothing when the account shows other keys', async () => {
    const fake = fakeGateway({ onChain: chainAccount({ ...KEYS, owner: KEYS.memo }) });
    const { outcome, created } = retry(fake.gateway);
    await assert.rejects(outcome, mismatch);
    assert.deepEqual(created, []);
    assert.deepEqual(fake.relayed, []);
  });

  it('resolves false when the relayed link does not show up', async () => {
    const fake = fakeGateway({ linkedAfter: Infinity });
    assert.equal(await retry(fake.gateway).outcome, false);
  });
});

describe('with the local clock an hour ahead of the chain head', () => {
  afterEach(() => mock.timers.reset());

  it('signs the graduation\'s link and the retried one expiring 10 minutes after the head block time', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse(`${HEAD_TIME}Z`) + 60 * 60 * 1000 });
    const fake = fakeGateway();
    await run(fake.gateway).outcome;
    await retry(fake.gateway).outcome;
    const signed = [fake.graduated[0].tx, ...fake.relayed];
    assert.deepEqual(signed.map((tx) => tx.expiration), ['2026-12-08T12:10:00', '2026-12-08T12:10:00']);
  });
});

describe('accountHasKeys', () => {
  it('takes a single-key authority whose weight meets a higher threshold', () => {
    const heavy = (key: string) => ({ weight_threshold: 2, account_auths: [], key_auths: [[key, 2]] });
    const entry = { ...chainAccount(KEYS), owner: heavy(KEYS.owner) };
    assert.equal(accountHasKeys(entry, ACCOUNT, KEYS), true);
    assert.equal(accountHasKeys({ ...entry, owner: { ...heavy(KEYS.owner), key_auths: [[KEYS.owner, 1]] } }, ACCOUNT, KEYS), false);
    assert.equal(accountHasKeys(null, ACCOUNT, KEYS), false);
  });
});

describe('postGraduate', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const tx = { app: 'lite_account_test', version: 1, operations: LINK, expiration: '2027-01-01T00:00:00' } as L2SignedFields;
  const answering = (status: number, body: unknown) => {
    const sent: unknown[] = [];
    globalThis.fetch = async (_input, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json(body, { status });
    };
    return sent;
  };

  it('posts only the link and reads the 202 with the keys it repeats', async () => {
    const sent = answering(202, { ok: true, account: ACCOUNT, create_trx_id: 'a', link_trx_id: null, path: 'paid', keys: KEYS });
    assert.deepEqual(await postGraduate({ tx: { ...tx, signatures: ['s'] } }), { account: ACCOUNT, link_trx_id: null, keys: KEYS });
    assert.deepEqual(sent, [{ tx: { ...tx, signatures: ['s'] } }]);
  });

  it('keeps the account a not_eligible refusal names', async () => {
    answering(403, { ok: false, code: 'not_eligible', message: 'already created', account: ACCOUNT });
    await assert.rejects(
      postGraduate({ tx: { ...tx, signatures: [] } }),
      (error: unknown) => error instanceof LiteGraduateRefusal && error.code === 'not_eligible' && error.account === ACCOUNT
    );
  });

  it('rejects an answer that is neither a 202 nor a refusal as relay_unavailable', async () => {
    answering(502, 'bad gateway');
    await assert.rejects(
      postGraduate({ tx: { ...tx, signatures: [] } }),
      (error: unknown) => error instanceof LiteGraduateRefusal && error.code === 'relay_unavailable'
    );
  });
});
