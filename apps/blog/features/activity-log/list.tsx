'use client';

import NotificationListItem from './list-item';
import { IAccountNotification } from '@hive/common-hiveio-packages/wax';
import { isFromCompromisedAccount } from '@hive/ui/config/lists/compromised-accounts';

const NotificationList = ({
  data,
  lastRead,
  isOwner
}: {
  data: IAccountNotification[] | null | undefined;
  lastRead: Date;
  /** Whether the reader owns these notifications: only then are unread ones marked. */
  isOwner: boolean;
}) => {
  return (
    <div className="flex flex-col divide-y divide-border-secondary">
      {data
        ?.filter((notification) => !isFromCompromisedAccount(notification))
        .map((notification: IAccountNotification, index: number) => (
          <NotificationListItem
            key={`${notification.id}-${notification.type}-${index}`}
            id={notification.id}
            date={notification.date}
            msg={notification.msg}
            score={notification.score}
            type={notification.type}
            url={notification.url}
            lastRead={lastRead}
            isOwner={isOwner}
          />
        ))}
    </div>
  );
};

export default NotificationList;
