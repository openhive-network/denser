import createHttpError from 'http-errors';
import type { NextApiHandler } from 'next';
import { getAccount } from '@transaction/lib/hive-api';
import { checkAccountNameFormat } from '@ui/lib/account-name-rules';

/** What `GET /api/posting-metadata?account=<name>` answers for an account that exists. */
export interface PostingMetadataResponse {
  postingJsonMetadata: string;
}

/**
 * `GET /api/posting-metadata?account=<name>`: the `posting_json_metadata` of `account`, read on the
 * server, so through the operator's API nodes only (DR-009) whatever node the browser uses. Answers 400
 * for an invalid account name and 404 for an account the chain does not have. Never cached, errors included.
 */
export const getPostingMetadata: NextApiHandler<PostingMetadataResponse> = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { account } = req.query;
  if (typeof account !== 'string' || checkAccountNameFormat(account)) {
    throw new createHttpError.BadRequest('Invalid account name');
  }
  const chainAccount = await getAccount(account);
  if (!chainAccount) throw new createHttpError.NotFound(`Hive account ${account} not found`);
  res.json({ postingJsonMetadata: chainAccount.posting_json_metadata });
};
