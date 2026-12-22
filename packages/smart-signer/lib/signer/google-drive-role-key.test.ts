import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WaxExternalSignatureProviderError, type IExternalWallet } from '@hiveio/wax-signers-external';
import { readDriveRoleKey } from './google-drive-role-key.ts';
import { missingKeyDialogProps } from './google-drive-missing-key.ts';

/** The decrypted wallet file as wax's `reloadStorageFile` returns it (data format 3.0.0) */
const WALLET_FILE = {
  version: '3.0.0',
  hive: {
    accounts: {
      alice: { roleDefinitions: { posting: { privateKey: 'alice-posting' }, active: { privateKey: 'alice-active' } } },
      bob: { roleDefinitions: { posting: { privateKey: 'bob-posting' } } }
    }
  },
  generalPurposeKeys: {}
};

/** A wallet as wax's class is: `reloadStorageFile` beside the `IExternalWallet` methods */
function walletReading(file: () => Promise<unknown>): { wallet: IExternalWallet; reads: boolean[] } {
  const reads: boolean[] = [];
  const wallet = {
    reloadStorageFile(allowCreation: boolean) {
      reads.push(allowCreation);
      return file();
    }
  };
  return { wallet: wallet as unknown as IExternalWallet, reads };
}

describe('readDriveRoleKey', () => {
  it("reads the one role's key of the account, without creating a file", async () => {
    const { wallet, reads } = walletReading(async () => WALLET_FILE);
    assert.equal(await readDriveRoleKey(wallet, 'alice', 'active'), 'alice-active');
    assert.equal(await readDriveRoleKey(wallet, 'bob', 'posting'), 'bob-posting');
    assert.deepEqual(reads, [false, false]);
  });

  it('rejects for a role the account lacks as wax does, so the missing key dialog shows', async () => {
    const { wallet } = walletReading(async () => WALLET_FILE);
    const error = await readDriveRoleKey(wallet, 'bob', 'active').catch((e: unknown) => e);
    assert.ok(error instanceof WaxExternalSignatureProviderError);
    assert.equal(error.message, 'No key found for account role: bob@active');
    assert.deepEqual(missingKeyDialogProps(error, 'bob', 'active'), { errorType: 'key_not_found', username: 'bob', keyType: 'active' });
  });

  it('rejects for an account the file lacks as wax does, so the missing account dialog shows', async () => {
    for (const account of ['carol', 'constructor', '__proto__']) {
      const { wallet } = walletReading(async () => WALLET_FILE);
      const error = await readDriveRoleKey(wallet, account, 'posting').catch((e: unknown) => e);
      assert.ok(error instanceof WaxExternalSignatureProviderError);
      assert.equal(error.message, `No key found for account: ${account}`);
      assert.deepEqual(missingKeyDialogProps(error, account, 'posting'), { errorType: 'account_not_found', username: account });
    }
  });

  it('rejects for an empty wallet as for a missing account', async () => {
    const { wallet } = walletReading(async () => ({ version: '3.0.0', hive: { accounts: {} } }));
    await assert.rejects(readDriveRoleKey(wallet, 'alice', 'posting'), { message: 'No key found for account: alice' });
  });

  it("passes on wax's failure to decrypt the file", async () => {
    const failure = new WaxExternalSignatureProviderError('Failed to decrypt wallet data.', undefined, 'DECRYPTION_FAILED');
    const { wallet } = walletReading(async () => {
      throw failure;
    });
    const error = await readDriveRoleKey(wallet, 'alice', 'posting').catch((e: unknown) => e);
    assert.equal(error, failure);
  });

  it('rejects a wallet that cannot read its file', async () => {
    const wallet = {} as IExternalWallet;
    await assert.rejects(readDriveRoleKey(wallet, 'alice', 'posting'), (error: unknown) => {
      assert.ok(!(error instanceof WaxExternalSignatureProviderError));
      return true;
    });
  });
});
