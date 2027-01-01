import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { AccountAuthorities } from '../validators/key-role.ts';

interface KeyPrompt {
  keyAuthority: { username: string; keyType: string };
  savedAs: string;
  i18nKeysForCaptions: { title: string; description: string; reason?: string };
}
interface TypedKey {
  password: string;
  rememberKey: '' | 'tab' | 'device';
}

/** What the signer meets outside itself, as each test sets it, and what it asked and announced */
const h = {
  /** The chain's accounts, read by the key check */
  accounts: {} as Record<string, AccountAuthorities & { name: string; memo_key?: string }>,
  whileChecking: () => {},
  whileReadingAccount: () => {},
  /** The other key types the typed key is the key of */
  sharedKeyTypes: [] as string[],
  storedUser: { isLoggedIn: true, username: 'alice' },
  typeKey: async (): Promise<TypedKey> => Promise.reject(new Error('No key prompt expected')),
  prompts: [] as KeyPrompt[],
  announced: 0
};
/** The origin's localStorage */
const storage = new Map<string, string>();
Object.assign(globalThis, {
  wifSignerHarness: h,
  window: globalThis,
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  }
});

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.wifSignerHarness;\n${source}`)}`;
const file = (path: string) => new URL(path, import.meta.url).href;
// Under node's type stripping the aliases do not resolve, and enums and type-only names do not load
const MODULES: Record<string, string> = {
  '@smart-signer/lib/signer/signer': harness('export let SignerOptions, SignTransaction;'),
  '@smart-signer/lib/signer/signer-hbauth': harness(`
    export class SignerHbauth {
      constructor(options, pack) { Object.assign(this, options, { pack }); }
      getKeyFromUser(options) { h.prompts.push(options); return h.typeKey(); }
    }
  `),
  '@hiveio/wax': harness('export let THexString, transaction; export const TTransactionPackType = { HF_26: 1, LEGACY: 2 };'),
  '@hiveio/hb-auth': harness('export let KeyAuthorityType;'),
  '@smart-signer/components/password-form': harness('export let PasswordFormOptions; export const PasswordFormMode = {};'),
  '@hive/ui/lib/logging': harness(
    'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop, debug: noop });'
  ),
  '@hive/ui/lib/user-cancelled': file('../../../ui/lib/user-cancelled.ts'),
  // As wax: a builder works on a copy of the transaction, and recovers the keys of the signatures added to it
  '@hive/common-hiveio-packages': harness(`
    export const getChain = async () => ({
      createTransactionFromProto: ({ digest, requires }) => {
        const signatures = [];
        const of = (role) => new Set(requires[role] ?? []);
        return {
          sigDigest: digest,
          requiredAuthorities: { owner: of('owner'), active: of('active'), posting: of('posting') },
          addSignature: (signature) => signatures.push(signature),
          get signatureKeys() {
            return signatures.map((signature) => {
              const [signedDigest, wif] = signature.split('|');
              if (signedDigest !== digest || wif === 'unrecoverable') throw new Error('No key can be recovered');
              return 'PUB(' + wif + ')';
            });
          }
        };
      }
    });
  `),
  '@transaction/lib/chain': harness(`
    const find_accounts = async ({ accounts }) => {
      h.whileChecking();
      return { accounts: accounts.flatMap((name) => h.accounts[name] ?? []) };
    };
    export const getReadChain = () => ({ api: { database_api: { find_accounts } } });
  `),
  '@smart-signer/lib/signer/verify-authority': file('./verify-authority.ts'),
  '@smart-signer/lib/signer/signature-authority': file('./signature-authority.ts'),
  '@smart-signer/lib/validators/key-role': file('../validators/key-role.ts'),
  '@smart-signer/lib/auth-failure': file('../auth-failure.ts'),
  '@smart-signer/lib/wrong-safe-storage-password': file('../wrong-safe-storage-password.ts'),
  '@smart-signer/lib/signer/replaced-keys': file('./replaced-keys.ts'),
  '@smart-signer/lib/utils': harness('export const isStorageAvailable = () => true;'),
  '@smart-signer/lib/signer/key-protection-signals': harness(
    'export const notifyPlaintextKeyUsed = () => {}, requestSafeStorageSession = () => {};'
  ),
  '@smart-signer/lib/ephemeral-beekeeper': harness(
    'export const signDigestWithWif = async (digest, wif) => digest + "|" + wif, warmEphemeralBeekeeper = () => {};'
  ),
  '@transaction/lib/missing-authority': harness(
    'export class MissingAuthorityError extends Error { constructor(role) { super(role); this.role = role; } }'
  ),
  '@transaction/lib/signed-out': file('../../../transaction/lib/signed-out.ts'),
  '@smart-signer/types/common': harness('export const KeyType = { active: "active" };'),
  '@smart-signer/lib/auth/shared-key-types': harness(
    'export const findSharedKeyTypes = async () => { await Promise.resolve(); h.whileReadingAccount(); return h.sharedKeyTypes; };'
  ),
  '@smart-signer/lib/signer/safe-storage-keys': harness(
    'export const notifySafeStorageKeysChanged = () => { h.announced += 1; };'
  ),
  '@smart-signer/lib/signer/signed-in-check': file('./signed-in-check.ts'),
  '@smart-signer/lib/auth/user-localstore': harness('export const getUser = () => h.storedUser;'),
  '@smart-signer/lib/signer/operation-summary': harness(
    'export let OperationSummary; export const summarizeOperations = () => ({});'
  ),
  '@smart-signer/lib/saved-login-name': file('../saved-login-name.ts'),
  '@smart-signer/lib/master-password': file('../master-password.ts'),
  '@smart-signer/lib/master-password-policy': file('../master-password-policy.ts'),
  '@smart-signer/lib/signer/pending-prompt': file('./pending-prompt.ts'),
  '@smart-signer/lib/signer/credential-storage': file('./credential-storage.ts'),
  '@smart-signer/lib/signer/tab-credentials': file('./tab-credentials.ts')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { SignerWif } = await import('./signer-wif.ts');
const { forgetAllTabCredentials, getTabWif, rememberTabWif, tabWifKeyTypes } = await import('./tab-credentials.ts');
const { wifCredentialKey } = await import('./credential-storage.ts');
const { SignedOutError } = await import('../../../transaction/lib/signed-out.ts');

/** The authority taking the key named after `role` alone: `posting-wif` is the posting key */
const roleKey = (role: string) => ({
  weight_threshold: 1,
  account_auths: [],
  key_auths: [[`PUB(${role}-wif)`, 1]] as [string, number][]
});
const MISSING_AUTHORITY = 'auth_error.missing_authority';
const DIGEST = 'digest';

beforeEach(() => {
  storage.clear();
  forgetAllTabCredentials();
  Object.assign(h, {
    accounts: { alice: { name: 'alice', owner: roleKey('owner'), active: roleKey('active'), posting: roleKey('posting') } },
    whileChecking: () => {},
    whileReadingAccount: () => {},
    sharedKeyTypes: [],
    storedUser: { isLoggedIn: true, username: 'alice' },
    typeKey: () => Promise.reject(new Error('No key prompt expected')),
    prompts: [],
    announced: 0
  });
});

const signerOf = (keyType: string) => new SignerWif({ username: 'alice', keyType } as never);

describe('SignerWif.rememberKey', () => {
  beforeEach(() => {
    h.sharedKeyTypes = ['active'];
  });

  it('remembers the key as every key type it is the key of', async () => {
    await signerOf('posting').rememberKey('posting', 'alice-wif', 'tab');
    assert.deepEqual(tabWifKeyTypes('alice', 'posting'), ['posting', 'active']);
  });

  it('remembers nothing when the user signed out while the account was read', async () => {
    h.whileReadingAccount = forgetAllTabCredentials;
    await signerOf('posting').rememberKey('posting', 'alice-wif', 'tab');
    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(getTabWif('alice', 'active'), null);
  });
});

describe('SignerWif.signTransaction', () => {
  /** Signs an operation of alice that needs her `role`, in a session with her `keyType` key */
  const sign = (keyType = 'posting', role = keyType, options: object = { requiredKeyType: role }) =>
    signerOf(keyType).signTransaction({
      digest: DIGEST,
      transaction: { digest: DIGEST, operations: [], requires: { [role]: ['alice'] } },
      ...options
    } as never);
  /** Saves `wif` in plaintext as alice's key of `role`, as earlier versions did */
  const save = (role: string, wif: string) => storage.set(wifCredentialKey('alice', role), JSON.stringify(wif));
  const savedKeys = () =>
    Object.fromEntries([...storage].map(([entry, wif]): [string, unknown] => [entry, JSON.parse(wif)]));
  const type = (password: string, rememberKey: TypedKey['rememberKey'] = '') => {
    h.typeKey = async () => ({ password, rememberKey });
  };
  /** The user signs out, in this tab or another, while the account is read for the nth time */
  const signOutInCheck = (nth: number) => {
    let checks = 0;
    h.whileChecking = () => {
      checks += 1;
      if (checks === nth) h.storedUser = { isLoggedIn: false, username: '' };
    };
  };
  const isMissingAuthority = (error: unknown) => {
    assert.ok(error instanceof Error && 'messageKey' in error, String(error));
    assert.equal(error.messageKey, MISSING_AUTHORITY);
    return true;
  };

  it('signs with the remembered key the account accepts, asking nothing', async () => {
    save('posting', 'posting-wif');
    assert.equal(await sign(), 'digest|posting-wif');

    rememberTabWif('alice', ['active'], 'active-wif');
    assert.equal(await sign('posting', 'active'), 'digest|active-wif');

    assert.deepEqual(h.prompts, []);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'posting-wif' });
  });

  it('asks for the key when none is remembered, giving no reason', async () => {
    type('posting-wif');
    assert.equal(await sign(), 'digest|posting-wif');

    assert.equal(h.prompts.length, 1);
    assert.equal(h.prompts[0].i18nKeysForCaptions.reason, undefined);
    assert.equal(getTabWif('alice', 'posting'), null);
  });

  it('asks once for a saved key the account replaced, saying why, signs with the one typed and forgets the old one', async () => {
    save('posting', 'replaced-wif');
    save('active', 'active-wif');
    type('posting-wif');

    assert.equal(await sign(), 'digest|posting-wif');

    assert.equal(h.prompts.length, 1);
    const [{ keyAuthority, savedAs, i18nKeysForCaptions }] = h.prompts;
    assert.deepEqual(keyAuthority, { username: 'alice', keyType: 'posting' });
    assert.equal(savedAs, 'alice');
    assert.equal(i18nKeysForCaptions.title, 'login_form.enter_key_title_posting');
    assert.equal(i18nKeysForCaptions.reason, 'broadcast_error.remembered_posting_key_not_authorized');
    assert.deepEqual(savedKeys(), { 'wif.alice@active': 'active-wif' });
    assert.equal(getTabWif('alice', 'posting'), null);
    assert.ok(h.announced > 0);
  });

  it('does the same for a replaced key of this tab, and remembers the one typed as chosen', async () => {
    rememberTabWif('alice', ['posting', 'active'], 'replaced-wif');
    type('posting-wif', 'tab');

    assert.equal(await sign(), 'digest|posting-wif');
    assert.equal(h.prompts.length, 1);
    assert.equal(getTabWif('alice', 'posting'), 'posting-wif');
    assert.equal(getTabWif('alice', 'active'), 'replaced-wif');

    assert.equal(await sign(), 'digest|posting-wif');
    assert.equal(h.prompts.length, 1);
  });

  it('asks for a replaced active key in a posting session, leaving the posting key', async () => {
    save('posting', 'posting-wif');
    save('active', 'replaced-wif');
    type('active-wif');

    assert.equal(await sign('posting', 'active'), 'digest|active-wif');

    assert.deepEqual(h.prompts[0].keyAuthority, { username: 'alice', keyType: 'active' });
    assert.notEqual(h.prompts[0].savedAs, 'alice');
    assert.equal(
      h.prompts[0].i18nKeysForCaptions.reason,
      'broadcast_error.remembered_active_key_not_authorized'
    );
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'posting-wif' });
  });

  it('keeps the saved key when the prompt is closed, which is the user’s cancel', async () => {
    save('posting', 'replaced-wif');
    const cancel = new Error('No password from user');
    h.typeKey = () => Promise.reject(cancel);

    await assert.rejects(sign(), cancel);

    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'replaced-wif' });
  });

  it('refuses a typed key the account does not take either, asking no second time and keeping the saved one', async () => {
    save('posting', 'replaced-wif');
    type('stranger-wif', 'tab');

    await assert.rejects(sign(), isMissingAuthority);

    assert.equal(h.prompts.length, 1);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'replaced-wif' });
    assert.equal(getTabWif('alice', 'posting'), null);
  });

  it('keeps a saved key that passes once it is typed: the node that refused it was behind', async () => {
    const { alice } = h.accounts;
    h.accounts = { alice: { ...alice, posting: roleKey('older') } };
    save('posting', 'posting-wif');
    h.typeKey = async () => {
      h.accounts = { alice };
      return { password: 'posting-wif', rememberKey: '' };
    };

    assert.equal(await sign(), 'digest|posting-wif');
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'posting-wif' });
  });

  it('keeps a saved key that is the key of another role of the account', async () => {
    save('posting', 'active-wif');
    type('posting-wif');

    assert.equal(await sign(), 'digest|posting-wif');

    assert.equal(h.prompts.length, 1);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'active-wif' });
  });

  it('keeps a saved key that is the memo key of the account', async () => {
    h.accounts.alice.memo_key = 'PUB(memo-wif)';
    save('posting', 'memo-wif');
    type('posting-wif');

    assert.equal(await sign(), 'digest|posting-wif');

    assert.equal(h.prompts.length, 1);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'memo-wif' });
  });

  it('neither asks nor forgets for an operation that needs another authority than the key’s', async () => {
    save('posting', 'posting-wif');

    await assert.rejects(sign('posting', 'owner', { singleSignKeyType: 'owner' }), isMissingAuthority);
    await assert.rejects(sign('posting', 'active', {}), isMissingAuthority);

    assert.deepEqual(h.prompts, []);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'posting-wif' });
  });

  it('neither asks nor forgets for another account the operation needs the authority of', async () => {
    h.accounts.bob = { ...h.accounts.alice, name: 'bob', posting: roleKey('bob') };
    save('posting', 'posting-wif');
    const signing = signerOf('posting').signTransaction({
      digest: DIGEST,
      transaction: { digest: DIGEST, operations: [], requires: { posting: ['alice', 'bob'] } }
    } as never);

    await assert.rejects(signing, isMissingAuthority);

    assert.deepEqual(h.prompts, []);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'posting-wif' });
  });

  it('neither asks nor forgets for a key the account lists at too little a weight', async () => {
    const keys = [...roleKey('posting').key_auths, ...roleKey('second').key_auths];
    h.accounts.alice.posting = { weight_threshold: 2, account_auths: [], key_auths: keys };
    save('posting', 'posting-wif');

    await assert.rejects(sign(), isMissingAuthority);

    assert.deepEqual(h.prompts, []);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'posting-wif' });
  });

  it('neither asks nor forgets when no key can be recovered from the signature', async () => {
    save('posting', 'unrecoverable');

    await assert.rejects(sign(), isMissingAuthority);

    assert.deepEqual(h.prompts, []);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'unrecoverable' });
  });

  it('names the posting key an active session needs instead of asking, as when none is remembered', async () => {
    save('posting', 'replaced-wif');

    await assert.rejects(sign('active', 'posting'), { role: 'posting' });

    assert.deepEqual(h.prompts, []);
    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'replaced-wif' });
  });

  it('asks a user signing in, before any is stored, the same way', async () => {
    h.storedUser = { isLoggedIn: false, username: '' };
    save('posting', 'replaced-wif');
    type('posting-wif', 'tab');

    assert.equal(await sign('posting', 'posting', {}), 'digest|posting-wif');

    assert.equal(h.prompts.length, 1);
    assert.deepEqual(savedKeys(), {});
    assert.equal(getTabWif('alice', 'posting'), 'posting-wif');
  });

  it('asks nothing of a user who signed out while the saved key was checked', async () => {
    save('posting', 'replaced-wif');
    signOutInCheck(1);

    await assert.rejects(sign(), SignedOutError);

    assert.deepEqual(h.prompts, []);
  });

  it('signs nothing for a user who signed out while asked', async () => {
    save('posting', 'replaced-wif');
    h.typeKey = async () => {
      h.storedUser = { isLoggedIn: true, username: 'bob' };
      return { password: 'posting-wif', rememberKey: 'tab' };
    };

    await assert.rejects(sign(), SignedOutError);

    assert.deepEqual(savedKeys(), { 'wif.alice@posting': 'replaced-wif' });
    assert.equal(getTabWif('alice', 'posting'), null);
  });

  it('remembers no key for a user who signed out while the typed one was checked', async () => {
    save('active', 'replaced-wif');
    type('active-wif', 'tab');
    signOutInCheck(2);

    await assert.rejects(sign('posting', 'active'), SignedOutError);

    assert.equal(getTabWif('alice', 'active'), null);
  });
});
