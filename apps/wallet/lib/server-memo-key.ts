import { FetchError, fetchJson } from '@smart-signer/lib/fetch-json';
import type { MemoKeyResponse } from '@smart-signer/lib/api-handlers/accounts/memo-key';
import { appApiPath } from '@ui/lib/app-api-path';
import type { MemoKeyRead } from '@/wallet/lib/recipient-memo-key';

const NOT_FOUND = 404;

/** The memo key of `account` as the wallet's server reads it (`GET /api/memo-key`); null for an unknown account. */
export const readServerMemoKey: MemoKeyRead = async (account) => {
  try {
    const { memoKey } = await fetchJson<MemoKeyResponse>(
      appApiPath(`/api/memo-key?account=${encodeURIComponent(account)}`),
      { cache: 'no-store' }
    );
    if (typeof memoKey !== 'string') throw new Error(`No memo key in the server's answer for ${account}`);
    return memoKey;
  } catch (error) {
    if (error instanceof FetchError && error.response.status === NOT_FOUND) return null;
    throw error;
  }
};
