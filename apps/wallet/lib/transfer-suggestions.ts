import type { TFunction } from 'i18next';
import type { IFollow, HiveOperation } from '@hive/common-hiveio-packages/wax';
import badActorList from '@ui/config/lists/bad-actor-list';

const BAD_ACTORS: ReadonlySet<string> = new Set(badActorList);

/** The account `username` sent funds to in `operation`, if `username` initiated it towards another account. */
const recipientOf = ({ op }: HiveOperation, username: string): string | undefined => {
  const value = op?.value;
  if (!value) return undefined;

  switch (op.type) {
    case 'transfer_operation':
    case 'transfer_to_savings_operation':
    case 'transfer_to_vesting_operation':
    case 'recurrent_transfer_operation':
      return value.from === username && value.to !== username ? value.to : undefined;
  }
  return undefined;
};

/**
 * The accounts suggested in the wallet's "To" fields: the accounts `username` sent funds to in the
 * history, by the number of those transfers, most first, followed by the accounts `username` follows.
 * Transfers others made to `username`, market fills and rewards add nobody. Each account appears once:
 * one that is both a recipient and followed keeps its transfer count. Bad actors are never suggested.
 */
export function createListWithSuggestions(
  username: string,
  t: TFunction<'common_wallet', undefined>,
  transferHistory?: HiveOperation[],
  followingList?: IFollow[]
): { username: string; about: string }[] {
  const counters = new Map<string, number>();
  for (const operation of transferHistory ?? []) {
    const accountName = recipientOf(operation, username);
    if (accountName && !BAD_ACTORS.has(accountName)) counters.set(accountName, (counters.get(accountName) ?? 0) + 1);
  }
  const transfers = [...counters.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([accountName, counter]) => ({
      username: accountName,
      about: t('profile.previous_transfers', { count: counter })
    }));
  const following = [...new Set(followingList?.map((e) => e.following))]
    .filter((accountName) => !counters.has(accountName) && !BAD_ACTORS.has(accountName))
    .map((accountName) => ({ username: accountName, about: t('profile.following') }));
  return [...transfers, ...following];
}
