import createHttpError from 'http-errors';
import type { NextApiHandler } from 'next';
import { getAccount } from '@transaction/lib/hive-api';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';

/** What `GET /api/memo-key?account=<name>` answers for an account that exists. */
export interface MemoKeyResponse {
  memoKey: string;
}

/**
 * `GET /api/memo-key?account=<name>`: the memo key of `account`, read on the server, so through the
 * operator's API nodes only (DR-009) whatever node the browser uses. Answers 400 for an invalid
 * account name and 404 for an account the chain does not have. Never cached.
 */
export const getMemoKey: NextApiHandler<MemoKeyResponse> = async (req, res) => {
  const { account } = req.query;
  if (typeof account !== 'string' || checkAccountNameFormat(account)) {
    throw new createHttpError.BadRequest('Invalid account name');
  }
  const chainAccount = await getAccount(account);
  if (!chainAccount) throw new createHttpError.NotFound(`Hive account ${account} not found`);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ memoKey: chainAccount.memo_key });
};
