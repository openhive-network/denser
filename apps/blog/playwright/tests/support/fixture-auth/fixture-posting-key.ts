import { FIXTURE_POSTING_PUBLIC_KEY } from './constants';

type RecordedAccount = { name?: string; posting?: { key_auths?: [string, number][] } };

/**
 * `response`, a recorded `find_accounts` answer, with FIXTURE_POSTING_PUBLIC_KEY among the posting keys
 * of each of `accounts`: the signers' key check then takes a signature of FIXTURE_POSTING_WIF as the
 * account's own, as it takes one of the real key the recording holds. Any other answer is returned as is.
 */
export function withFixturePostingKey(response: unknown, accounts: ReadonlySet<string>): unknown {
  const result = (response as { result?: { accounts?: unknown } } | null)?.result;
  if (!result || !Array.isArray(result.accounts)) return response;
  if (accounts.size === 0) return response;
  const served = (result.accounts as RecordedAccount[]).map((recorded) => {
    const keys = recorded.posting?.key_auths;
    if (!recorded.name || !accounts.has(recorded.name) || !keys || keys.some(([key]) => key === FIXTURE_POSTING_PUBLIC_KEY)) {
      return recorded;
    }
    return { ...recorded, posting: { ...recorded.posting, key_auths: [...keys, [FIXTURE_POSTING_PUBLIC_KEY, 1]] } };
  });
  return { ...(response as object), result: { ...result, accounts: served } };
}
