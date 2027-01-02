import type { IAccountNotification } from '@hive/common-hiveio-packages/wax';

type Notifications = IAccountNotification[] | null | undefined;

const isOlder = (item: IAccountNotification, than: IAccountNotification): boolean =>
  // Ids are time-ordered and exceed 2^53, see `IAccountNotification`.
  BigInt(item.id ?? 0) < BigInt(than.id ?? 0);

/**
 * The list to show after the head page was fetched again.
 *
 * The fresh head replaces everything in the range it covers: two answers can differ in any row, not
 * only at the top, because votes enter and leave the list with their payout. Once older pages were
 * asked for (`hasOlderPages`), the loaded rows older than the head's last one stay below it, so the
 * pages join without a gap. An empty head leaves `loaded` as it is.
 */
export function replaceHeadNotifications(
  loaded: Notifications,
  head: Notifications,
  hasOlderPages: boolean
): Notifications {
  if (!head || head.length === 0) return loaded;
  if (!loaded || !hasOlderPages) return head;

  const lastOfHead = head[head.length - 1];
  return [...head, ...loaded.filter((item) => isOlder(item, lastOfHead))];
}

/** `loaded` followed by the rows of the next page it does not hold yet. */
export function appendOlderNotifications(
  loaded: Notifications,
  olderPage: IAccountNotification[]
): IAccountNotification[] {
  const loadedIds = new Set(loaded?.map((item) => item.id));
  return [...(loaded ?? []), ...olderPage.filter((item) => !loadedIds.has(item.id))];
}
