'use client';

import NotificationListItem from './list-item';
import { IAccountNotification } from '@hive/common-hiveio-packages/wax';
import { isFromCompromisedAccount } from '@hive/ui/config/lists/compromised-accounts';

const NotificationList = ({
  data,
  lastRead
}: {
  data: IAccountNotification[] | null | undefined;
  lastRead: Date;
}) => {
  return (
    <div className="flex flex-col divide-y divide-border-secondary">
      {data?.filter((notification) => !isFromCompromisedAccount(notification)).map((notification: IAccountNotification, index: number) => (
        <NotificationListItem
          key={`${notification.id}-${notification.type}-${index}`}
          date={notification.date}
          msg={notification.msg}
          score={notification.score}
          type={notification.type}
          url={notification.url}
          lastRead={lastRead}
        />
      ))}
    </div>
  );
};

export default NotificationList;
