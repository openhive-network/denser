import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Under node's type stripping the aliases do not resolve, nor does the pino logger load: stand in a
// silent logger, and a chain the tests set through `chain.current`
const CHAIN_MODULE =
  'data:text/javascript,export const chain = { current: null }; export const getChain = async () => chain.current;';
const MODULES: Record<string, string> = {
  '@hive/common-hiveio-packages': CHAIN_MODULE,
  '@ui/lib/logging': 'data:text/javascript,export const getLogger = () => ({ error: () => {} });',
  '@ui/lib/account-name-rules': new URL('../../ui/lib/account-name-rules.ts', import.meta.url).href,
  './owner-change': new URL('./owner-change.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { chain } = await import(CHAIN_MODULE);
const { readOwnerChange } = await import('./read-owner-change.ts');

const ACCOUNT = 'alice';
const PASSWORD = 'P5MasterPasswordOfAlice';
const OLD_OWNER_KEY = 'STM6OwnerKeyDerivedFromThePassword';
const DAY_MS = 24 * 60 * 60 * 1000;

let requests: { method: string; params: unknown }[] = [];
let failing: string | null = null;
const HONEST_ANSWERS = { recoveryAccount: 'hive.recovery', recoveryPeriod: 2592000000000 };

/**
 * A chain whose owner history of ACCOUNT is `history`, replaced `daysAgo` days ago, with ACCOUNT's
 * recovery account and the recovery period of get_config as `answers` gives them
 */
function useChain(
  history: { daysAgo: number; key: string }[],
  answers: { recoveryAccount: unknown; recoveryPeriod: unknown } = HONEST_ANSWERS
): void {
  const lastValidTime = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 19);
  const answer = (method: string, result: unknown) => async (params: unknown) => {
    requests.push({ method, params });
    if (failing === method) throw new Error('Unable to acquire database lock');
    return result;
  };
  chain.current = {
    calculatePublicKey: () => {
      throw new Error('not a private key');
    },
    getPrivateKeyFromPassword: (account: string, role: string, password: string) => ({
      associatedPublicKey: account === ACCOUNT && role === 'owner' && password === PASSWORD ? OLD_OWNER_KEY : 'STM5Other'
    }),
    api: {
      database_api: {
        find_owner_histories: answer('find_owner_histories', {
          owner_auths: history.map(({ daysAgo, key }, id) => ({
            account: ACCOUNT,
            id,
            last_valid_time: lastValidTime(daysAgo),
            previous_owner_authority: { weight_threshold: 1, account_auths: [], key_auths: [[key, 1]] }
          }))
        }),
        get_config: answer('get_config', { HIVE_OWNER_AUTH_RECOVERY_PERIOD: answers.recoveryPeriod }),
        find_accounts: answer('find_accounts', {
          accounts: [{ name: ACCOUNT, recovery_account: answers.recoveryAccount }]
        })
      }
    }
  };
}

beforeEach(() => {
  requests = [];
  failing = null;
});

describe('readOwnerChange', () => {
  it("names the owner key a refused master password derives, sending only the account's name", async () => {
    useChain([{ daysAgo: 3, key: OLD_OWNER_KEY }]);
    const notice = await readOwnerChange(ACCOUNT, PASSWORD);
    assert.equal(notice?.kind, 'replaced-key');
    assert.equal(notice?.recoveryAccount, 'hive.recovery');
    const sent = JSON.stringify(requests);
    assert.ok(!sent.includes(PASSWORD) && !sent.includes(OLD_OWNER_KEY), sent);
    assert.deepEqual(requests[0], { method: 'find_owner_histories', params: { owner: ACCOUNT } });
  });

  it('gives the deadline of the honest answer', async () => {
    useChain([{ daysAgo: 3, key: OLD_OWNER_KEY }]);
    const notice = await readOwnerChange(ACCOUNT, PASSWORD);
    assert.ok(notice?.kind === 'replaced-key');
    assert.equal(notice.change.recoverableUntil?.getTime(), notice.change.replacedAt.getTime() + 30 * DAY_MS);
  });

  for (const recoveryAccount of ['ask bob for help', 'a'.repeat(200), 'Hive.Recovery', '', 42, null]) {
    it(`names no recovery account for a recovery_account of ${JSON.stringify(recoveryAccount).slice(0, 24)}`, async () => {
      useChain([{ daysAgo: 3, key: OLD_OWNER_KEY }], { ...HONEST_ANSWERS, recoveryAccount });
      const notice = await readOwnerChange(ACCOUNT, PASSWORD);
      assert.ok(notice?.kind === 'replaced-key');
      assert.equal(notice.recoveryAccount, null);
      assert.ok(notice.change.recoverableUntil);
    });
  }

  for (const recoveryPeriod of [86400000000, '25920000000000', 'soon']) {
    it(`gives no deadline for a recovery period of ${recoveryPeriod}`, async () => {
      useChain([{ daysAgo: 3, key: OLD_OWNER_KEY }], { ...HONEST_ANSWERS, recoveryPeriod });
      const notice = await readOwnerChange(ACCOUNT, PASSWORD);
      assert.ok(notice?.kind === 'replaced-key');
      assert.equal(notice.change.recoverableUntil, null);
      assert.equal(notice.recoveryAccount, 'hive.recovery');
    });
  }

  it('gives no notice when the only entry lies in the future', async () => {
    useChain([{ daysAgo: -2, key: OLD_OWNER_KEY }]);
    assert.equal(await readOwnerChange(ACCOUNT, PASSWORD), null);
  });

  it('reads nothing more when the owner history is empty', async () => {
    useChain([]);
    assert.equal(await readOwnerChange(ACCOUNT, PASSWORD), null);
    assert.deepEqual(
      requests.map(({ method }) => method),
      ['find_owner_histories']
    );
  });

  for (const method of ['find_owner_histories', 'get_config', 'find_accounts']) {
    it(`gives no notice when ${method} fails`, async () => {
      useChain([{ daysAgo: 3, key: OLD_OWNER_KEY }]);
      failing = method;
      assert.equal(await readOwnerChange(ACCOUNT, PASSWORD), null);
    });
  }
});
