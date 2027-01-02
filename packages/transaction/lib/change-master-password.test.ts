import { describe, it } from 'mocha';
import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import * as passwordChange from './password-change';
import * as authorityThreshold from './authority-threshold';
import * as signedOut from './signed-out';

type TBuilderCallback = (builder: { pushOperation: (operation: unknown) => void }) => void;
type TRole = 'owner' | 'active' | 'posting';
type TKeys = Record<'owner' | 'active', { old: string; new: string }> & { posting?: { old: string; new: string } };

interface IAuthority {
  weight_threshold: number;
  account_auths: Record<string, number>;
  key_auths: Record<string, number>;
}

interface ITransactionServiceUnderTest {
  signerOptions: unknown;
  processHiveAppOperation: (cb: TBuilderCallback, transactionOptions?: unknown) => Promise<unknown>;
  changeMasterPassword: (
    account: string,
    keys: TKeys,
    newMemoKey: string,
    ownerWif: string,
    options: unknown
  ) => Promise<unknown>;
  updateAuthority: (operation: unknown, options?: unknown) => Promise<unknown>;
}

/** A role of wax's `AccountAuthorityUpdateOperation`, as far as the service uses it */
class FakeRole {
  changed = false;
  constructor(public value: IAuthority) {}

  has(entry: string) {
    return entry in this.value.key_auths || entry in this.value.account_auths;
  }

  replace(old: string, weight: number, next: string) {
    delete this.value.key_auths[old];
    this.value.key_auths[next] = weight;
    this.changed = true;
  }

  remove(entry: string) {
    delete this.value.key_auths[entry];
    delete this.value.account_auths[entry];
    this.changed = true;
  }
}

class FakeMemo {
  changed = false;
  constructor(public value: string) {}

  set(key: string) {
    this.value = key;
    this.changed = true;
  }
}

/** The account's authorities as the API node answers them, for the next `createFor` */
let nodeAnswer: Record<TRole, IAuthority> & { memo: string };

class FakeAuthorityOperation {
  private readonly roles: Record<TRole, FakeRole> & { memo: FakeMemo };

  constructor(answer: typeof nodeAnswer) {
    const copy = (authority: IAuthority) =>
      new FakeRole({
        weight_threshold: authority.weight_threshold,
        account_auths: { ...authority.account_auths },
        key_auths: { ...authority.key_auths }
      });
    this.roles = {
      owner: copy(answer.owner),
      active: copy(answer.active),
      posting: copy(answer.posting),
      memo: new FakeMemo(answer.memo)
    };
  }

  static async createFor() {
    return new FakeAuthorityOperation(nodeAnswer);
  }

  role(level: TRole | 'memo') {
    return this.roles[level];
  }

  authority(level: TRole): FakeRole {
    return this.roles[level];
  }
}

/** The one operation a call signed */
function onlySigned(signed: unknown[]): FakeAuthorityOperation {
  expect(signed).to.have.length(1);
  const [operation] = signed;
  if (!(operation instanceof FakeAuthorityOperation)) throw new Error('signed something else than the authority update');
  return operation;
}

/**
 * `index.ts` imports wax, WorkerBee and the signers, none of which load under mocha, so it is
 * transpiled without them and given stand-ins for the imports it reaches at load and in the
 * methods under test. An import outside this list fails the load rather than resolving to nothing.
 */
const STUBS: Record<string, unknown> = {
  '@hiveio/wax': { AccountAuthorityUpdateOperation: FakeAuthorityOperation },
  '@hiveio/workerbee': {},
  '@smart-signer/lib/signer/get-signer': {},
  '@smart-signer/lib/signer/one-time-signer': {},
  '@smart-signer/lib/signer/signer': {},
  '@smart-signer/lib/signer/signed-in-check': {},
  '@smart-signer/lib/signer/same-session-check': {},
  '@hive/ui/lib/logging': { getLogger: () => ({}) },
  './lib/utils': {},
  './lib/chain': { getChain: async () => ({}) },
  './lib/publishing-app': {},
  './lib/post-category': {},
  './lib/signer-options': { subscribeToSignerOptions: () => undefined },
  './lib/signed-out': signedOut,
  './lib/hive-api': {},
  './lib/profile-metadata': {},
  './lib/comment-metadata': {},
  './lib/required-key-type': {},
  './lib/operation-names': {},
  './lib/workerbee-session': { WorkerBeeSession: class {} },
  './lib/transaction-inclusion': { inclusionLookupOf: () => async () => false },
  './lib/broadcast-failure': {},
  './lib/server-transaction-status': {},
  './lib/broadcast-record-store': {},
  './lib/follow-list-reset': {},
  './lib/transaction-expiration': {},
  './lib/unconfirmed-broadcasts': { UnconfirmedBroadcasts: class {} },
  './lib/broadcast-settlement': {},
  './lib/password-change': passwordChange,
  './lib/authority-threshold': authorityThreshold,
  './lib/validate-hive-account': {},
  './lib/validation': {}
};

function loadTransactionService(): ITransactionServiceUnderTest {
  const source = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  });
  const stubRequire = (id: string) => {
    if (!(id in STUBS)) throw new Error(`index.ts imports ${id}, which this test does not stub`);
    return STUBS[id];
  };
  const module = { exports: {} as { TransactionService: new () => ITransactionServiceUnderTest } };
  new Function('exports', 'require', 'module', outputText)(module.exports, stubRequire, module);
  return new module.exports.TransactionService();
}

const single = (key: string): IAuthority => ({ weight_threshold: 1, account_auths: {}, key_auths: { [key]: 1 } });

const MASTER_ACCOUNT = {
  owner: single('OWNER_old'),
  active: single('ACTIVE_old'),
  posting: { ...single('POSTING_old'), account_auths: { 'ecency.app': 1, 'peakd.app': 1 } },
  memo: 'MEMO_old'
};

const ALL_KEYS: TKeys = {
  owner: { old: 'OWNER_old', new: 'OWNER_new' },
  active: { old: 'ACTIVE_old', new: 'ACTIVE_new' },
  posting: { old: 'POSTING_old', new: 'POSTING_new' }
};

/**
 * Runs `changeMasterPassword` of alice against `answer`, with `signedInUser` signed in; returns the operations it
 * signed (none when it threw) and how.
 */
async function changePassword(answer: typeof nodeAnswer, keys: TKeys = ALL_KEYS, signedInUser = 'alice') {
  nodeAnswer = answer;
  const service = loadTransactionService();
  service.signerOptions = { username: signedInUser, loginType: 'keychain' };
  const signed: unknown[] = [];
  let options: unknown;
  service.processHiveAppOperation = async (cb, transactionOptions) => {
    cb({ pushOperation: (operation) => signed.push(operation) });
    options = transactionOptions;
    return { transactionId: 'f00d' };
  };
  let error: unknown;
  try {
    await service.changeMasterPassword('alice', keys, 'MEMO_new', '5Jowner', { observe: true });
  } catch (thrown) {
    error = thrown;
  }
  return { signed, options, error };
}

const refusal = (role: TRole, reason: passwordChange.PasswordChangeRefusalReason) => (error: unknown) =>
  error instanceof passwordChange.PasswordChangeRefusedError && error.role === role && error.reason === reason;

describe('TransactionService.changeMasterPassword', () => {
  it('signs exactly the new keys, drops the posting account entries and sets the new memo key', async () => {
    const { signed, options, error } = await changePassword(MASTER_ACCOUNT);

    expect(error).to.equal(undefined);
    expect(options).to.deep.equal({ observe: true, signingWif: '5Jowner' });
    const operation = onlySigned(signed);
    expect(operation.role('owner').value).to.deep.equal(single('OWNER_new'));
    expect(operation.role('active').value).to.deep.equal(single('ACTIVE_new'));
    expect(operation.role('posting').value).to.deep.equal(single('POSTING_new'));
    expect(operation.role('memo').value).to.equal('MEMO_new');
  });

  it('leaves a kept posting authority as it is, its apps included, and still sets the memo key', async () => {
    const { owner, active } = ALL_KEYS;
    const { signed } = await changePassword(MASTER_ACCOUNT, { owner, active });

    const operation = onlySigned(signed);
    expect(operation.role('posting').value).to.deep.equal(MASTER_ACCOUNT.posting);
    expect(operation.role('posting').changed).to.equal(false);
    expect(operation.role('memo').value).to.equal('MEMO_new');
  });

  it('signs nothing and names the role and reason when a replaced role would hold more than its new key', async () => {
    const cases: Array<[typeof nodeAnswer, (error: unknown) => boolean]> = [
      [{ ...MASTER_ACCOUNT, owner: { ...single('OWNER_old'), account_auths: { mallory: 1 } } }, refusal('owner', 'account')],
      [{ ...MASTER_ACCOUNT, active: { ...single('ACTIVE_old'), account_auths: { mallory: 1 } } }, refusal('active', 'account')],
      [{ ...MASTER_ACCOUNT, owner: { ...single('OWNER_old'), key_auths: { OWNER_old: 1, MALLORY: 1 } } }, refusal('owner', 'other_key')],
      [{ ...MASTER_ACCOUNT, posting: { ...single('POSTING_old'), key_auths: { POSTING_old: 1, MALLORY: 1 } } }, refusal('posting', 'other_key')],
      [{ ...MASTER_ACCOUNT, active: { ...single('ACTIVE_old'), weight_threshold: 2 } }, refusal('active', 'threshold')],
      [{ ...MASTER_ACCOUNT, posting: { ...single('POSTING_old'), weight_threshold: 0 } }, refusal('posting', 'threshold')]
    ];
    for (const [answer, isExpected] of cases) {
      const { signed, error } = await changePassword(answer);
      expect(signed, JSON.stringify(answer)).to.have.length(0);
      expect(isExpected(error), String(error)).to.equal(true);
    }
  });

  it('signs nothing unless the account is the signed-in user', async () => {
    for (const signedInUser of ['', 'bob']) {
      const { signed, error } = await changePassword(MASTER_ACCOUNT, ALL_KEYS, signedInUser);
      expect(signed).to.have.length(0);
      expect(error).to.be.instanceOf(signedOut.SignedOutError);
    }
  });

  it('signs nothing when another account got signed in while the node answered', async () => {
    nodeAnswer = MASTER_ACCOUNT;
    const service = loadTransactionService();
    service.signerOptions = { username: 'alice' };
    const signed: unknown[] = [];
    service.processHiveAppOperation = async (cb) => {
      service.signerOptions = { username: 'bob' };
      cb({ pushOperation: (operation) => signed.push(operation) });
      return {};
    };
    const error = await service
      .changeMasterPassword('alice', ALL_KEYS, 'MEMO_new', '5Jowner', { observe: true })
      .catch((thrown: unknown) => thrown);
    expect(signed).to.have.length(0);
    expect(error).to.be.instanceOf(signedOut.SignedOutError);
  });

  it('signs nothing when the account no longer has the key to replace', async () => {
    const { signed, error } = await changePassword({ ...MASTER_ACCOUNT, active: single('ACTIVE_other') });
    expect(signed).to.have.length(0);
    expect(String(error)).to.include('Wrong master password');
  });

  it('tells why the change failed as the broadcast does', async () => {
    nodeAnswer = MASTER_ACCOUNT;
    const service = loadTransactionService();
    service.signerOptions = { username: 'alice' };
    const notConfirmed = new Error('Transaction f00d was not found in a block');
    service.processHiveAppOperation = async () => {
      throw notConfirmed;
    };
    const error = await service
      .changeMasterPassword('alice', ALL_KEYS, 'MEMO_new', '5Jowner', { observe: true })
      .catch((thrown: unknown) => thrown);
    expect(error).to.equal(notConfirmed);
  });

  it('does not check a posting authority it keeps', async () => {
    const { owner, active } = ALL_KEYS;
    const shared = { ...MASTER_ACCOUNT, posting: { ...single('POSTING_old'), weight_threshold: 2, key_auths: { A: 1, B: 1 } } };
    const { signed, error } = await changePassword(shared, { owner, active });

    expect(error).to.equal(undefined);
    expect(signed).to.have.length(1);
  });
});

describe('TransactionService.updateAuthority', () => {
  const operationWith = (thresholds: Partial<Record<TRole, number>>) => {
    const operation = new FakeAuthorityOperation(MASTER_ACCOUNT);
    for (const role of ['owner', 'active', 'posting'] as const) {
      const threshold = thresholds[role];
      if (threshold === undefined) continue;
      operation.authority(role).value.weight_threshold = threshold;
      operation.authority(role).changed = true;
    }
    return operation;
  };

  const update = async (operation: FakeAuthorityOperation) => {
    const service = loadTransactionService();
    const signed: unknown[] = [];
    service.processHiveAppOperation = async (cb) => {
      cb({ pushOperation: (pushed) => signed.push(pushed) });
      return {};
    };
    let error: unknown;
    try {
      await service.updateAuthority(operation);
    } catch (thrown) {
      error = thrown;
    }
    return { signed, error };
  };

  it('refuses a changed role with a weight threshold below 1 before signing', async () => {
    for (const threshold of [0, 0.5, -1]) {
      const { signed, error } = await update(operationWith({ active: threshold }));
      expect(signed).to.have.length(0);
      expect(String(error)).to.include('active authority needs a threshold of at least 1');
    }
  });

  it('signs a change whose thresholds are 1 or more', async () => {
    const { signed, error } = await update(operationWith({ owner: 2, posting: 1 }));
    expect(error).to.equal(undefined);
    expect(signed).to.have.length(1);
  });
});
