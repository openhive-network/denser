/** The author payout split of a 50%-HBD post; its token names are not translated. */
export const PAYOUT_SPLIT_TEXT = '50% HBD / 50% HP';

/**
 * The split read left to right in every UI direction: as a bare RTL run each "%" would land left of
 * its number and the first "50%" apart from "HBD".
 */
export function PayoutSplit() {
  return <bdi dir="ltr">{PAYOUT_SPLIT_TEXT}</bdi>;
}

/**
 * `<value>` of a payout sentence ("Author rewards: <value>{{rewards}}</value>"): isolated with
 * dir=auto, so the split keeps its LTR order after an Arabic label and a translated payout name
 * keeps its own direction.
 */
export const PAYOUT_VALUE_COMPONENTS = { value: <bdi /> };
