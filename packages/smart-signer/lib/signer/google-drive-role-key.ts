import { WaxExternalSignatureProviderError, type IExternalWallet } from '@hiveio/wax-signers-external';
import type { TRole } from '@hiveio/wax';

const KEY_NOT_FOUND_CODE = 'KEY_NOT_FOUND';

/** What wax's wallet class has, beyond `IExternalWallet`, to read the decrypted wallet file */
interface WalletFileReader {
  reloadStorageFile(allowCreation: boolean): Promise<unknown>;
}

function canReadWalletFile(wallet: IExternalWallet): wallet is IExternalWallet & WalletFileReader {
  return typeof Reflect.get(wallet, 'reloadStorageFile') === 'function';
}

const ownRecord = (record: unknown, name: string): unknown =>
  typeof record === 'object' && record !== null && Object.hasOwn(record, name) ? Reflect.get(record, name) : undefined;

/**
 * The private key of `account`'s `role` in the wallet `wallet` opened: the file is read and decrypted
 * once more, and nothing of it but that key is kept. Rejects as wax's `loadForHiveKey` does, with
 * WaxExternalSignatureProviderError: `KEY_NOT_FOUND` for an account or a role the file lacks, in
 * wax's words (which `missingKeyDialogProps` tells apart), and `DECRYPTION_FAILED` for a file the
 * wallet's key does not decrypt.
 */
export async function readDriveRoleKey(wallet: IExternalWallet, account: string, role: TRole): Promise<string> {
  if (!canReadWalletFile(wallet)) throw new Error('The Google Drive wallet does not let its file be read');
  const walletFile = await wallet.reloadStorageFile(false);
  const accountData = ownRecord(ownRecord(ownRecord(walletFile, 'hive'), 'accounts'), account);
  if (accountData === undefined) {
    throw new WaxExternalSignatureProviderError(`No key found for account: ${account}`, undefined, KEY_NOT_FOUND_CODE);
  }
  const privateKey = ownRecord(ownRecord(ownRecord(accountData, 'roleDefinitions'), role), 'privateKey');
  if (typeof privateKey !== 'string') {
    throw new WaxExternalSignatureProviderError(
      `No key found for account role: ${account}@${role}`,
      undefined,
      KEY_NOT_FOUND_CODE
    );
  }
  return privateKey;
}
