import { describe, it } from 'mocha';
import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import * as transactionInclusion from './transaction-inclusion';
import * as broadcastFailure from './broadcast-failure';
import * as transactionExpiration from './transaction-expiration';
import * as unconfirmedBroadcasts from './unconfirmed-broadcasts';
import type { TransactionOutcome } from './transaction-inclusion';

type TBuilderCallback = (builder: { pushOperation: (operation: unknown) => void }) => void;

interface ITransactionServiceUnderTest {
  signerOptions: unknown;
  processHiveAppOperation: (
    cb: TBuilderCallback,
    transactionOptions?: unknown
  ) => Promise<{ transactionId: string; included?: Promise<boolean> }>;
}

const TRANSFER = { transfer_operation: { from: 'alice', to: 'bob', amount: '1.000 HIVE', memo: '' } };
const transfer: TBuilderCallback = (builder) => builder.pushOperation(TRANSFER);

/** wax's error for a memo leaking a private key, which it throws before sending anything */
class WaxPrivateKeyLeakDetectedException extends Error {}

/** wax's error for a node's JSON-RPC error answer */
class WaxChainApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WaxChainApiError';
  }
}

/** WorkerBee's own error, which its `broadcast` rejects with when its listener expires */
class WorkerBeeError extends Error {}

/** wax's error for a request of `method` that got no answer in time */
const requestTimeout = (method: string) =>
  Object.assign(new Error('Request timed out'), {
    name: 'WaxRequestTimeoutError',
    request: { data: JSON.stringify({ method }) }
  });

const SHORT_INCLUSION_TIMEOUT_MS = 20;

/**
 * The session's block scanner: it sees the transaction in a block (`sees`), starts one block after the
 * transaction's (`skips`), or fails, for an observed broadcast, with the error given.
 */
type TScanner = 'sees' | 'skips' | Error;

function newBot(world: IWorld) {
  return {
    broadcast: async ({ id }: { id: string }) => {
      world.broadcasts.push(id);
      if (world.scanner instanceof Error) throw world.scanner;
      if (world.scanner === 'skips') {
        throw new WorkerBeeError(
          `Transaction #${id} (legacy: #) broadcasted successfully, but listener has expired.\nBlocks analyzed: 102 - 103`
        );
      }
    },
    observe: {
      onTransactionIds: (...ids: string[]) => ({
        onBlock: () => ({
          subscribe: ({ next }: { next: (block: transactionInclusion.IScannedBlock) => void }) => {
            const timer = setTimeout(() => next({ transactions: world.scanner === 'sees' ? { [ids[0]]: {} } : {} }), 1);
            return { unsubscribe: () => clearTimeout(timer) };
          }
        })
      })
    }
  };
}

/** What the chain, the signer and the app's server are asked, shared by the pages of one test */
interface IWorld {
  /** What `broadcast_transaction` answers next: nothing for an accepted transaction */
  broadcastAnswer: () => Promise<void>;
  /** What the app's server answers about a recorded transaction */
  outcome: TransactionOutcome;
  /** Runs before the app's server answers: throws for a failed lookup */
  onStatusLookup: () => void;
  scanner: TScanner;
  /** Whether the user signed out, or in as another account, since the broadcast */
  sessionOver: boolean;
  broadcasts: string[];
  /** How often the session's signer signed */
  signatures: number;
  /** The keys given to sign a transaction with, each time one did */
  givenKeys: string[];
  statusLookups: number;
  /** The ids each status lookup asked about */
  lookedUpIds: (readonly string[])[];
  built: number;
  /** Local storage: what every page of the app sees */
  store: Map<string, readonly unconfirmedBroadcasts.IUnconfirmedBroadcast[]>;
}

function newWorld(): IWorld {
  return {
    broadcastAnswer: async () => undefined,
    outcome: 'may_still_apply',
    onStatusLookup: () => undefined,
    scanner: 'sees',
    sessionOver: false,
    broadcasts: [],
    signatures: 0,
    givenKeys: [],
    statusLookups: 0,
    lookedUpIds: [],
    built: 0,
    store: new Map()
  };
}

/** A transaction as wax builds one: a new id for every build, expiring in ten minutes */
function buildTransaction(world: IWorld) {
  const build = ++world.built;
  const operations: unknown[] = [];
  const expiration = new Date(Date.now() + 10 * 60_000).toISOString().slice(0, 19);
  return {
    id: `hf26-${build}`,
    legacy_id: `legacy-${build}`,
    sigDigest: `digest-${build}`,
    transaction: { operations, expiration },
    pushOperation: (operation: unknown) => operations.push(operation),
    validate: () => undefined,
    addSignature: () => undefined,
    toApi: () => '',
    toApiJson: () => ({ id: `hf26-${build}` })
  };
}

/**
 * `index.ts`, as one page of the app loads it, with stand-ins for wax, WorkerBee, the signer and the app's
 * server, and the registry of broadcasts that may still apply as it is, on `world`'s storage.
 */
function loadPage(world: IWorld): ITransactionServiceUnderTest {
  const signer = {
    pack: 'hf26',
    signTransaction: async () => {
      world.signatures += 1;
      return 'signature';
    }
  };
  const chain = {
    createTransaction: async () => buildTransaction(world),
    api: {
      network_broadcast_api: {
        broadcast_transaction: async ({ trx }: { trx: { id: string } }) => {
          world.broadcasts.push(trx.id);
          await world.broadcastAnswer();
        }
      }
    }
  };
  // Waits that never end: no settle loop runs on past the test
  class UnconfirmedBroadcasts<T> extends unconfirmedBroadcasts.UnconfirmedBroadcasts<T> {
    constructor(...[lookUp, onSettled, store]: ConstructorParameters<typeof unconfirmedBroadcasts.UnconfirmedBroadcasts<T>>) {
      super(lookUp, onSettled, store, { now: () => Date.now(), wait: () => new Promise(() => undefined) });
    }
  }
  const stubs: Record<string, unknown> = {
    '@hiveio/wax': { WaxPrivateKeyLeakDetectedException },
    '@hiveio/workerbee': { WorkerBeeError },
    '@smart-signer/lib/signer/get-signer': { getSigner: () => signer },
    '@smart-signer/lib/signer/one-time-signer': {
      oneTimeSigner: (wif: string) => ({
        pack: 'hf26',
        signTransaction: async () => {
          world.givenKeys.push(wif);
          return 'signature';
        }
      })
    },
    '@smart-signer/lib/signer/signer': { isBroadcastingSigner: () => false },
    '@smart-signer/lib/signer/signed-in-check': { requireStillSignedInAs: () => undefined },
    '@smart-signer/lib/signer/same-session-check': {
      sameSessionCheck: () => () => {
        if (world.sessionOver) throw new Error('No user is signed in to sign the transaction');
      }
    },
    '@hive/ui/lib/logging': { getLogger: () => ({ info() {}, warn() {}, error() {}, debug() {} }) },
    './lib/utils': {},
    './lib/chain': { getChain: async () => chain },
    './lib/publishing-app': {},
    './lib/post-category': {},
    './lib/signer-options': { subscribeToSignerOptions: () => undefined },
    './lib/signed-out': { requireSignedIn: () => undefined, requireStillSignedInAs: () => undefined },
    './lib/hive-api': {},
    './lib/profile-metadata': {},
    './lib/comment-metadata': {},
    './lib/required-key-type': { resolveRequiredKeyType: () => 'active' },
    './lib/operation-names': { getOperationNames: () => [] },
    './lib/workerbee-session': {
      WorkerBeeSession: class {
        use = async (task: (bot: unknown) => Promise<unknown>) => task(newBot(world));
      }
    },
    './lib/transaction-inclusion': { ...transactionInclusion, INCLUSION_TIMEOUT_MS: SHORT_INCLUSION_TIMEOUT_MS },
    './lib/broadcast-failure': broadcastFailure,
    './lib/server-transaction-status': {
      lookUpTransactionStatus: async (transactionIds: readonly string[]) => {
        world.statusLookups += 1;
        world.lookedUpIds.push(transactionIds);
        world.onStatusLookup();
        return world.outcome;
      }
    },
    './lib/broadcast-record-store': {
      localBroadcastRecordStore: {
        read: (account: string) => [...(world.store.get(account) ?? [])],
        write: (account: string, broadcasts: readonly unconfirmedBroadcasts.IUnconfirmedBroadcast[]) =>
          world.store.set(account, [...broadcasts])
      }
    },
    './lib/follow-list-reset': {},
    './lib/transaction-expiration': transactionExpiration,
    './lib/unconfirmed-broadcasts': { UnconfirmedBroadcasts },
    './lib/broadcast-settlement': { notifyBroadcastSettled: () => undefined },
    './lib/password-change': {},
    './lib/authority-threshold': {},
    './lib/validate-hive-account': {},
    './lib/validation': {}
  };
  const source = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  });
  const stubRequire = (id: string) => {
    if (!(id in stubs)) throw new Error(`index.ts imports ${id}, which this test does not stub`);
    return stubs[id];
  };
  const module = { exports: {} as { TransactionService: new () => ITransactionServiceUnderTest } };
  new Function('exports', 'require', 'module', outputText)(module.exports, stubRequire, module);
  const service = new module.exports.TransactionService();
  service.signerOptions = { username: 'alice', loginType: 'wif', keyType: 'active', storageType: 'localStorage' };
  return service;
}

const failing = (error: unknown) => async () => Promise.reject(error);

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.fail('the transfer did not fail'),
    (error: unknown) => error
  );
}

const NODE_FAILURES: Record<string, () => unknown> = {
  'a JSON-RPC error answer': () => new WaxChainApiError('Assert Exception: insufficient funds'),
  'an HTTP 502': () => new Error('Status: 502. Status Text: Bad Gateway'),
  'an expiration rejection': () => new WaxChainApiError('transaction_expiration_exception: now < trx.expiration'),
  'a timeout': () => Object.assign(new Error('Request timed out'), { name: 'WaxRequestTimeoutError' })
};

describe('TransactionService resending a transaction that may still apply', () => {
  for (const [kind, failure] of Object.entries(NODE_FAILURES)) {
    it(`records the transaction before the broadcast and keeps it after ${kind}`, async () => {
      const world = newWorld();
      world.broadcastAnswer = async () => {
        // The record is there while the request is out
        expect(world.store.get('alice')?.map(({ transactionId }) => transactionId)).to.deep.equal(['hf26-1']);
        throw failure();
      };
      const page = loadPage(world);

      const error = await rejectionOf(page.processHiveAppOperation(transfer));

      expect(error).to.have.property('transactionId', 'hf26-1');
      expect(error).to.satisfy(
        (caught: unknown) =>
          caught instanceof broadcastFailure.BroadcastFailedError ||
          caught instanceof transactionInclusion.TransactionNotConfirmedError
      );
      expect(world.store.get('alice')).to.have.length(1);
    });
  }

  it('drops the record without a word once the node accepts the transaction', async () => {
    const world = newWorld();
    const page = loadPage(world);

    expect(await page.processHiveAppOperation(transfer)).to.deep.equal({ transactionId: 'hf26-1' });
    expect(world.store.get('alice')).to.deep.equal([]);
    expect(world.statusLookups).to.equal(0);
  });

  it('drops the record when the failure came before the request: wax refused a leaking memo', async () => {
    const world = newWorld();
    world.broadcastAnswer = failing(new WaxPrivateKeyLeakDetectedException('private key in memo'));
    const page = loadPage(world);

    expect(await rejectionOf(page.processHiveAppOperation(transfer))).to.be.instanceOf(
      WaxPrivateKeyLeakDetectedException
    );
    expect(world.store.get('alice')).to.deep.equal([]);
  });

  it('on a retry in the same page, broadcasts the same transaction and signs nothing', async () => {
    const world = newWorld();
    world.broadcastAnswer = failing(new WaxChainApiError('Assert Exception: comment interval'));
    const page = loadPage(world);
    await rejectionOf(page.processHiveAppOperation(transfer));

    world.broadcastAnswer = async () => undefined;
    expect(await page.processHiveAppOperation(transfer)).to.deep.equal({ transactionId: 'hf26-1' });

    expect(world.broadcasts).to.deep.equal(['hf26-1', 'hf26-1']);
    expect(world.signatures).to.equal(1);
    expect(world.statusLookups).to.equal(1);
    expect(world.store.get('alice')).to.deep.equal([]);
  });

  it('resends one signed with a key given for it likewise, neither keeping the key nor asking the signer', async () => {
    const world = newWorld();
    world.broadcastAnswer = failing(new Error('Status: 502. Status Text: Bad Gateway'));
    const page = loadPage(world);
    await rejectionOf(page.processHiveAppOperation(transfer, { signingWif: '5Jentered' }));
    expect(world.store.get('alice')?.map(({ transactionId }) => transactionId)).to.deep.equal(['hf26-1']);
    expect(JSON.stringify(world.store.get('alice'))).not.to.include('5Jentered');

    world.broadcastAnswer = async () => undefined;
    expect(await page.processHiveAppOperation(transfer, { signingWif: '5Jentered' })).to.deep.equal({
      transactionId: 'hf26-1'
    });

    expect(world.broadcasts).to.deep.equal(['hf26-1', 'hf26-1']);
    expect(world.givenKeys).to.deep.equal(['5Jentered']);
    expect(world.signatures).to.equal(0);
    expect(world.store.get('alice')).to.deep.equal([]);
  });

  it('after a reload, holds the same operations back while the server says they may still apply', async () => {
    const world = newWorld();
    world.broadcastAnswer = failing(new Error('Status: 502. Status Text: Bad Gateway'));
    await rejectionOf(loadPage(world).processHiveAppOperation(transfer));

    const reloaded = loadPage(world);
    const error = await rejectionOf(reloaded.processHiveAppOperation(transfer));

    expect(error).to.be.instanceOf(unconfirmedBroadcasts.EarlierBroadcastPendingError);
    expect(error).to.include({ state: 'may_still_apply', transactionId: 'hf26-1' });
    expect(world.broadcasts).to.deep.equal(['hf26-1']);
    expect(world.signatures).to.equal(1);
  });

  it('after a reload, tells the user the earlier one applied once the server finds it in a block', async () => {
    const world = newWorld();
    world.broadcastAnswer = failing(new Error('Status: 502. Status Text: Bad Gateway'));
    await rejectionOf(loadPage(world).processHiveAppOperation(transfer));
    world.outcome = 'applied';

    const error = await rejectionOf(loadPage(world).processHiveAppOperation(transfer));

    expect(error).to.include({ state: 'applied', transactionId: 'hf26-1' });
    expect(world.signatures).to.equal(1);
  });

  for (const outcome of ['expired', 'too_old'] as const) {
    it(`after a reload, signs a new transaction once the server answers ${outcome}`, async () => {
      const world = newWorld();
      world.broadcastAnswer = failing(new Error('Status: 502. Status Text: Bad Gateway'));
      await rejectionOf(loadPage(world).processHiveAppOperation(transfer));
      world.outcome = outcome;
      world.broadcastAnswer = async () => undefined;

      expect(await loadPage(world).processHiveAppOperation(transfer)).to.deep.equal({ transactionId: 'hf26-2' });
      expect(world.signatures).to.equal(2);
      expect(world.broadcasts).to.deep.equal(['hf26-1', 'hf26-2']);
    });
  }

  it("never resends another account's transaction", async () => {
    const world = newWorld();
    world.broadcastAnswer = failing(new Error('Status: 502. Status Text: Bad Gateway'));
    const page = loadPage(world);
    await rejectionOf(page.processHiveAppOperation(transfer));

    page.signerOptions = { username: 'bob', loginType: 'wif', keyType: 'active', storageType: 'localStorage' };
    world.broadcastAnswer = async () => undefined;
    expect(await page.processHiveAppOperation(transfer)).to.deep.equal({ transactionId: 'hf26-2' });
    expect(world.statusLookups).to.equal(0);
  });
});

const BOTH_IDS = ['hf26-1', 'legacy-1'];

/** Worlds whose lookup does not bring back a success, by what happens to it */
const FRUITLESS_LOOKUPS: Record<string, (world: IWorld) => void> = {
  'finds it in no block': () => undefined,
  fails: (world) => {
    world.onStatusLookup = () => {
      throw new Error('server unreachable');
    };
  },
  'finds it after the user signed out or switched account': (world) => {
    world.outcome = 'applied';
    world.onStatusLookup = () => {
      world.sessionOver = true;
    };
  }
};

describe('TransactionService observing a transaction whose block the scanner skipped', () => {
  const observe = { observe: true };

  it('resolves and drops the record when the server finds it in a block', async () => {
    const world = newWorld();
    Object.assign(world, { scanner: 'skips', outcome: 'applied' });

    expect(await loadPage(world).processHiveAppOperation(transfer, observe)).to.deep.equal({ transactionId: 'hf26-1' });
    expect(world.lookedUpIds).to.deep.equal([BOTH_IDS]);
    expect(world.store.get('alice')).to.deep.equal([]);
  });

  it('resolves when a read of the scanner timed out and the server finds it in a block', async () => {
    const world = newWorld();
    Object.assign(world, { scanner: requestTimeout('block_api.get_block'), outcome: 'applied' });

    expect(await loadPage(world).processHiveAppOperation(transfer, observe)).to.deep.equal({ transactionId: 'hf26-1' });
  });

  for (const [kind, prepare] of Object.entries(FRUITLESS_LOOKUPS)) {
    it(`rejects as not confirmed and keeps the record when the lookup ${kind}`, async () => {
      const world = newWorld();
      world.scanner = 'skips';
      prepare(world);

      const error = await rejectionOf(loadPage(world).processHiveAppOperation(transfer, observe));

      expect(error).to.be.instanceOf(transactionInclusion.TransactionNotConfirmedError);
      expect(error).to.have.property('transactionId', 'hf26-1');
      expect(world.statusLookups).to.equal(1);
      expect(world.store.get('alice')).to.have.length(1);
    });
  }

  it('makes no lookup when the scanner saw it', async () => {
    const world = newWorld();

    expect(await loadPage(world).processHiveAppOperation(transfer, observe)).to.deep.equal({ transactionId: 'hf26-1' });
    expect(world.statusLookups).to.equal(0);
  });

  for (const [kind, failure] of Object.entries({
    'a signature mismatch': new WorkerBeeError(
      'Transaction broadcast error: Signatures mismatch in broadcast result at index: 0'
    ),
    'a signature count mismatch': new WorkerBeeError(
      'Transaction broadcast error: Signatures length mismatch in broadcast result'
    ),
    'a timeout of the broadcast request': requestTimeout('network_broadcast_api.broadcast_transaction'),
    "the node's refusal": new WaxChainApiError('Assert Exception: insufficient funds')
  })) {
    it(`stays an error, without a lookup, after ${kind}`, async () => {
      const world = newWorld();
      Object.assign(world, { scanner: failure, outcome: 'applied' });

      const error = await rejectionOf(loadPage(world).processHiveAppOperation(transfer, observe));

      expect(error).to.have.property('cause', failure);
      expect(world.statusLookups).to.equal(0);
      expect(world.store.get('alice')).to.have.length(1);
    });
  }
});

describe('TransactionService confirming in the background a transaction whose block the scanner skipped', () => {
  async function confirm(world: IWorld): Promise<boolean | undefined> {
    const { included } = await loadPage(world).processHiveAppOperation(transfer, { confirmInBackground: true });
    return included;
  }

  it('reports it included and drops the record when the server finds it in a block', async () => {
    const world = newWorld();
    Object.assign(world, { scanner: 'skips', outcome: 'applied' });

    expect(await confirm(world)).to.equal(true);
    expect(world.lookedUpIds).to.deep.equal([BOTH_IDS]);
    expect(world.store.get('alice')).to.deep.equal([]);
  });

  for (const [kind, prepare] of Object.entries(FRUITLESS_LOOKUPS)) {
    it(`reports it not included and keeps the record when the lookup ${kind}`, async () => {
      const world = newWorld();
      world.scanner = 'skips';
      prepare(world);

      expect(await confirm(world)).to.equal(false);
      expect(world.statusLookups).to.equal(1);
      expect(world.store.get('alice')).to.have.length(1);
    });
  }

  it('makes no lookup when the scanner saw it', async () => {
    const world = newWorld();

    expect(await confirm(world)).to.equal(true);
    expect(world.statusLookups).to.equal(0);
  });
});
