import { asset } from '@hiveio/wax';
import { transactionService } from '@transaction/lib/lazy-transaction-service';
import {
  OBSERVE,
  useOperationMutation,
  withBroadcastResult
} from '@ui/components/hooks/use-operation-mutation';

/** `vestingShares` in VESTS: 0 revokes the delegation. */
type DelegateParams = { delegator: string; delegatee: string; vestingShares: asset };

/** Makes delegate vesting shares transaction. */
export const useDelegateMutation = () =>
  useOperationMutation({
    name: 'useDelegateMutation',
    run: withBroadcastResult(({ delegator, delegatee, vestingShares }: DelegateParams) =>
      transactionService.delegateVestingShares(delegator, delegatee, vestingShares, OBSERVE)
    ),
    invalidate: ({ delegator }: DelegateParams) => [
      ['vestingDelegation', delegator],
      ['expiringVestingDelegations', delegator]
    ],
    reportErrors: false
  });
