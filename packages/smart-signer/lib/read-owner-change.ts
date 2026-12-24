import { getChain } from '@hive/common-hiveio-packages';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';
import { getLogger } from '@ui/lib/logging';
import { confirmsRecoveryPeriod, ownerChangeNotice, typedOwnerKey, type OwnerChangeNotice } from './owner-change';

const logger = getLogger('app');

/** The node's `recovery_account`, null when it is not an account name */
function checkedRecoveryAccount(recoveryAccount: unknown): string | null {
  return typeof recoveryAccount === 'string' && checkAccountNameFormat(recoveryAccount) === null
    ? recoveryAccount
    : null;
}

/**
 * Reads, through the page's API nodes, what `account`'s owner history tells about `typed`, a key or
 * password just refused for it (`ownerChangeNotice`). Only the account name is sent: `typed`, and the
 * owner key it stands for, are compared in the page and kept nowhere. Resolves with null when the
 * history holds no recoverable entry, and when a read fails. The node's answers say only what passes
 * the app's checks: a recovery account that is an account name, a deadline the node's recovery period
 * confirms, changes at chain times not in the future (`ownerChangeNotice`).
 */
export async function readOwnerChange(account: string, typed: string): Promise<OwnerChangeNotice | null> {
  try {
    const chain = await getChain();
    const { owner_auths: history } = await chain.api.database_api.find_owner_histories({ owner: account });
    if (history.length === 0) return null;
    const [config, { accounts }] = await Promise.all([
      chain.api.database_api.get_config({}),
      chain.api.database_api.find_accounts({ accounts: [account], delayed_votes_active: false })
    ]);
    const [found] = accounts;
    if (!found) return null;
    const typedKey = typedOwnerKey(account, typed, {
      publicKeyOf: (wif) => chain.calculatePublicKey(wif),
      ownerKeyFromPassword: (name, password) =>
        chain.getPrivateKeyFromPassword(name, 'owner', password).associatedPublicKey
    });
    return ownerChangeNotice({
      account,
      recoveryAccount: checkedRecoveryAccount(found.recovery_account),
      history,
      periodConfirmed: confirmsRecoveryPeriod(config.HIVE_OWNER_AUTH_RECOVERY_PERIOD),
      typedKey,
      now: new Date()
    });
  } catch (error) {
    logger.error(error, 'Cannot read the owner history of @%s; showing the refusal alone', account);
    return null;
  }
}
