'use client';
import { IFollowList } from '@hive/common-hiveio-packages/wax';
import { useMemo, useState } from 'react';
import { getAccountFull } from '@transaction/lib/hive-api';
import { useQuery, UseQueryResult } from '@tanstack/react-query';
import ListVariant from './list-variant';
import ListLoadError from './list-load-error';

const CHUNK_SIZE = 10;

export default function ProfileLists({
  username,
  variant,
  listQuery
}: {
  username: string;
  variant: 'blacklisted' | 'muted' | 'follow_blacklist' | 'follow_muted';
  listQuery: UseQueryResult<IFollowList[]>;
}) {
  const profileQuery = useQuery({
    queryKey: ['profileData', username],
    queryFn: () => getAccountFull(username),
    retry: false
  });
  const { data } = listQuery;
  const profilData = profileQuery.data;
  // A failed background refresh keeps the data it had: only a read that left nothing to show fails the page.
  // A refetch of a failed query without data puts it back to pending, so a past error keeps the page failed.
  const failedReads = [listQuery, profileQuery].filter(
    (query) => query.data === undefined && (query.isError || query.errorUpdateCount > 0)
  );
  const [filter, setFilter] = useState('');

  const splitArrays = useMemo(() => {
    const filteredNames =
      data?.filter((e) => e.name !== 'null' && e.name.toLowerCase().includes(filter.toLowerCase())) ?? [];
    if (!filteredNames.length) return [];

    return Array.from({ length: Math.ceil(filteredNames.length / CHUNK_SIZE) }, (_, i) =>
      filteredNames.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
    );
  }, [data, filter]);

  const retryFailedReads = () => {
    for (const query of failedReads) void query.refetch();
  };

  if (failedReads.length > 0) {
    return <ListLoadError onRetry={retryFailedReads} isRetrying={failedReads.some((query) => query.isFetching)} />;
  }

  return profilData ? (
    <ListVariant
      variant={variant}
      username={username}
      profileData={profilData}
      data={data}
      splitArrays={splitArrays}
      onSearchChange={setFilter}
    />
  ) : null;
}
