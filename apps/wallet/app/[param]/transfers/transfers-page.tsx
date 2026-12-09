'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getDynamicGlobalProperties,
  getFeedHistory,
  getFollowing
} from '@transaction/lib/hive-api';
import { getAccount } from '@transaction/lib/hive-api';
import { FullAccount } from '@hive/common-hiveio-packages/wax';
import { getOpenOrder, getSavingsWithdrawals } from '@/wallet/lib/hive';
import { createListWithSuggestions } from '@/wallet/lib/transfer-suggestions';
import Loading from '@ui/components/loading';
import AccountHistory from '@/wallet/feature/transfers-page/account-history';
import RewardsBanner from '@/wallet/feature/transfers-page/rewards-banner';
import PendingSavingsWithdrawals from '@/wallet/feature/transfers-page/pending-savings-withdrawals';
import WalletBalancesTable from '@/wallet/feature/transfers-page/wallet-balances-table';
import BalancesError from '@/wallet/feature/transfers-page/balances-error';
import { useTranslation } from '@/wallet/i18n/client';
import WalletMenu from '@/wallet/components/wallet-menu';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import FinancialReport from '@/wallet/components/financial-report';
import env from '@beam-australia/react-env';
import { useAccountHistory } from '@/wallet/feature/transfers-page/hooks/use-account-history';

export default function TransfersPage({ username }: { username: string }) {
  const { t } = useTranslation('common_wallet');
  const blogURL = env('BLOG_DOMAIN');
  const { user } = useUserClient();
  const queryClient = useQueryClient();
  // The profile layout already holds this account (prefetched on the server): start from it instead
  // of a second find_accounts. Mutations still refresh it through the 'accountData' key.
  // The reads the balances need fail over across API nodes themselves; a failure shows the retry at once.
  const accountQuery = useQuery({
    queryKey: ['accountData', username],
    queryFn: () => getAccount(username),
    enabled: Boolean(username),
    initialData: () => queryClient.getQueryData<FullAccount>(['profileData', username]),
    initialDataUpdatedAt: () => queryClient.getQueryState(['profileData', username])?.dataUpdatedAt,
    retry: false
  });
  const dynamicQuery = useQuery({
    queryKey: ['dynamicGlobalPropertiesData'],
    queryFn: () => getDynamicGlobalProperties(),
    retry: false
  });

  const { data: followingData } = useQuery({
    queryKey: ['following', username],
    queryFn: () => getFollowing({ account: username })
  });

  const accountHistory = useAccountHistory(username, user.username);
  const historyFeedQuery = useQuery({
    queryKey: ['feedHistory'],
    queryFn: () => getFeedHistory(),
    retry: false
  });
  const { data: accountData, isPending: accountLoading } = accountQuery;
  const { data: dynamicData, isPending: dynamicLoading } = dynamicQuery;
  const { data: historyFeedData, isPending: historyFeedLoading } = historyFeedQuery;
  // A failed background refresh keeps the data it had: only a read that left nothing to show fails the page.
  // A refetch of a failed query without data puts it back to pending, so a past error keeps the page failed.
  const failedReads = [accountQuery, dynamicQuery, historyFeedQuery].filter(
    (query) => query.data === undefined && (query.isError || query.errorUpdateCount > 0)
  );
  const retryFailedReads = () => {
    for (const query of failedReads) void query.refetch();
  };

  const { data: withdrawals } = useQuery({
    queryKey: ['savingsWithdrawalsFrom', username],
    queryFn: () => getSavingsWithdrawals(username)
  });

  const { data: openOrders } = useQuery({
    queryKey: ['openOrders', username],
    queryFn: () => getOpenOrder(username),
    enabled: Boolean(username)
  });

  const listOfAccounts = createListWithSuggestions(username, t, accountHistory.operations, followingData);

  if (failedReads.length > 0) {
    return (
      <div className="flex w-full flex-col items-center">
        <WalletMenu username={username} />
        <BalancesError
          onRetry={retryFailedReads}
          isRetrying={failedReads.some((query) => query.isFetching)}
        />
      </div>
    );
  }

  if (
    accountLoading ||
    dynamicLoading ||
    historyFeedLoading ||
    !accountData ||
    !dynamicData ||
    !historyFeedData
  ) {
    return (
      <Loading
        loading={
          accountLoading ||
          dynamicLoading ||
          historyFeedLoading ||
          !accountData ||
          !dynamicData ||
          !historyFeedData
        }
      />
    );
  }

  return (
    <div className="flex w-full flex-col items-center ">
      <WalletMenu username={username} />
      <RewardsBanner
        username={username}
        isOwner={user?.username === username}
        rewardBalances={{
          reward_hive_balance: accountData.reward_hive_balance,
          reward_hbd_balance: accountData.reward_hbd_balance,
          reward_vesting_hive: accountData.reward_vesting_hive
        }}
      />
      <WalletBalancesTable
        username={username}
        accountData={accountData}
        dynamicData={dynamicData}
        historyFeedData={historyFeedData}
        listOfAccounts={listOfAccounts}
        isOwner={user?.username === username}
        currentUsername={user?.username}
        blogURL={blogURL}
        openOrders={openOrders}
      />
      <div className="w-full max-w-6xl">
        <PendingSavingsWithdrawals username={username} withdrawals={withdrawals} />
        {user.username === username && (
          <FinancialReport username={username} />
        )}
        <AccountHistory
          username={username}
          dynamicData={dynamicData}
          history={accountHistory}
        />
      </div>
    </div>
  );
}
