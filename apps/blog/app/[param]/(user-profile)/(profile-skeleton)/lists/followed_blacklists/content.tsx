'use client';

import { useFollowListQuery } from '@/blog/components/hooks/use-follow-list';
import ProfileLists from '@/blog/features/account-lists/profile-lists-component';
import { IFollowList } from '@hive/common-hiveio-packages/wax';

const type = 'follow_blacklist';

const FollowedBlacklistContent = ({
  param,
  initialData
}: {
  param: string;
  initialData: IFollowList[] | null;
}) => {
  const username = param.replace('%40', '');
  const listQuery = useFollowListQuery(username, type, initialData);

  return <ProfileLists username={username} variant="follow_blacklist" listQuery={listQuery} />;
};
export default FollowedBlacklistContent;
