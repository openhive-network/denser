import { useCallback, useState } from 'react';
import { getLogger } from '@ui/lib/logging';
import { readServerVestingTotals } from '@/wallet/lib/server-vesting-totals';
import {
  confirmVestingAmount,
  type VestingConfirmation,
  VestingConversionUnavailableError
} from '@/wallet/lib/vesting-conversion';

const logger = getLogger('app');

/**
 * The VESTS a power down or a delegation confirmation shows and its OK signs, converted from the
 * typed HP with the wallet's server's vesting totals. `prepare` resolves false, and leaves no
 * confirmation, when the server cannot answer them: `unavailable` then stays true until the next
 * `prepare`.
 */
export function useVestingConfirmation() {
  const [confirmation, setConfirmation] = useState<VestingConfirmation | null>(null);
  const [converting, setConverting] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const prepare = useCallback(async (hp: string) => {
    setConfirmation(null);
    setUnavailable(false);
    setConverting(true);
    try {
      setConfirmation(await confirmVestingAmount(hp, readServerVestingTotals));
      return true;
    } catch (error) {
      if (!(error instanceof VestingConversionUnavailableError)) throw error;
      logger.error(error, 'HP to VESTS conversion could not be confirmed by the server');
      setUnavailable(true);
      return false;
    } finally {
      setConverting(false);
    }
  }, []);

  return { confirmation, converting, unavailable, prepare };
}
