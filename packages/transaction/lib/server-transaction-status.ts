import { fetchJson } from '@smart-signer/lib/fetch-json';
import type { TransactionStatusResponse } from '@smart-signer/lib/api-handlers/chain/transaction-status';
import { appApiPath } from '@ui/lib/app-api-path';
import { isTransactionOutcome, toChainTime, type TransactionStatusLookup } from './transaction-inclusion';

/**
 * What the chain says of a transaction, as the app's server reads it from the operator's nodes
 * (`GET /api/transaction-status`), whatever node the browser uses. Rejects when the server cannot tell.
 */
export const lookUpTransactionStatus: TransactionStatusLookup = async (transactionIds, expiration) => {
  const query = new URLSearchParams();
  new Set(transactionIds).forEach((id) => query.append('id', id));
  if (expiration) query.set('expiration', toChainTime(expiration));
  const { outcome } = await fetchJson<Partial<TransactionStatusResponse> | null>(
    appApiPath(`/api/transaction-status?${query}`),
    { cache: 'no-store' }
  ).then((answer) => answer ?? {});
  if (!isTransactionOutcome(outcome)) throw new Error(`No transaction outcome in the server's answer: ${outcome}`);
  return outcome;
};
