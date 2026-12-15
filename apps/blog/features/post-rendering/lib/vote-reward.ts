import { formatDollars } from '@ui/lib/locale-format';

const ZERO_REWARD_BELOW = 0.0001;

/**
 * A vote's reward in dollars with the 2 decimals every voter-list value has. A reward of either sign
 * under $0.0001 shows as $0.00, so dust never reads "-$0.00".
 */
export function formatVoteReward(reward: number, locale: string): string {
  return formatDollars(Math.abs(reward) < ZERO_REWARD_BELOW ? 0 : reward, locale);
}
