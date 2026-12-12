import { requireEncryptedMemoFor } from '@smart-signer/lib/memo-layout';

/** A read of an account's memo key: null for an account the node does not have. */
export type MemoKeyRead = (account: string) => Promise<string | null>;

/** The browser's API node and the wallet's server answered different memo keys for the recipient. */
export class MemoKeyMismatchError extends Error {
  constructor(account: string) {
    super(`The selected API node and the server answered different memo keys for ${account}`);
    this.name = 'MemoKeyMismatchError';
  }
}

/** The wallet's server could not say what the recipient's memo key is. */
export class ServerMemoKeyUnavailableError extends Error {
  constructor(account: string, options?: ErrorOptions) {
    super(`The server could not read the memo key of ${account}`, options);
    this.name = 'ServerMemoKeyUnavailableError';
  }
}

/** Neither the browser's node nor the server has the recipient account. */
export class UnknownRecipientError extends Error {
  constructor(account: string) {
    super(`Unknown account ${account}`);
    this.name = 'UnknownRecipientError';
  }
}

async function confirmRecipientMemoKey(
  account: string,
  readFromBrowserNode: MemoKeyRead,
  readFromServer: MemoKeyRead
): Promise<string> {
  const [browserRead, serverRead] = await Promise.allSettled([
    readFromBrowserNode(account),
    readFromServer(account)
  ]);
  if (serverRead.status === 'rejected') {
    throw new ServerMemoKeyUnavailableError(account, { cause: serverRead.reason });
  }
  if (browserRead.status === 'rejected') throw browserRead.reason;
  const serverKey = serverRead.value;
  if (browserRead.value !== serverKey) throw new MemoKeyMismatchError(account);
  if (serverKey === null) throw new UnknownRecipientError(account);
  return serverKey;
}

/** Where the recipient's memo key is read from, and how the memo is encrypted to it. */
export interface RecipientMemoEncryption {
  readFromBrowserNode: MemoKeyRead;
  readFromServer: MemoKeyRead;
  encrypt: (memoKey: string) => Promise<string>;
}

/**
 * `memo` encrypted to the memo key of `toAccount` that the wallet's server read through the
 * operator's nodes (DR-009). Nothing is encrypted unless the browser's node answers the same key,
 * and the result must be a memo encrypted to that key (`requireEncryptedMemoFor`).
 *
 * @throws {ServerMemoKeyUnavailableError} when `readFromServer` fails.
 * @throws {UnknownRecipientError} when neither read has the account.
 * @throws {MemoKeyMismatchError} when the reads differ, including one having the account and the other not.
 * @throws what `readFromBrowserNode` throws when the server answered, what `encrypt` throws, and
 *   `requireEncryptedMemoFor`'s errors.
 */
export async function encryptMemoForRecipient(
  toAccount: string,
  memo: string,
  { readFromBrowserNode, readFromServer, encrypt }: RecipientMemoEncryption
): Promise<string> {
  const memoKey = await confirmRecipientMemoKey(toAccount, readFromBrowserNode, readFromServer);
  return requireEncryptedMemoFor(await encrypt(memoKey), memo, memoKey);
}
