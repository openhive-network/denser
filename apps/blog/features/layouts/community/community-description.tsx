'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@hive/ui/components/card';
import BasePathLink from '@/blog/components/base-path-link';
import ln2list from '@/blog/lib/ln2list';
import { IAccountNotification, Community } from '@hive/common-hiveio-packages/wax';
import { SubsListDialog } from './subscription-list-dialog';
import { ActivityLogDialog } from '../../activity-log/dialog';
import { Badge } from '@ui/components/badge';
import { useTranslation } from '@/blog/i18n/client';
import { useEffect, useState } from 'react';
import SubscribeCommunity from '../../community-profile/subscribe-community';
import NewPost from './new-post-button';
import PostRestrictionNote from './post-restriction-note';
import { getPostRestriction } from '../../community-profile/lib/post-permission';
import CommunityDescriptionBody from './community-description-body';
import EditCommunityDialog from '../../community-profile/edit-dialog';
import { Separator } from '@ui/components';
import clsx from 'clsx';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { communityRoleLabel } from '@/blog/features/community-profile/lib/utils';

const CommunityDescription = ({
  data,
  subs,
  notificationData,
  username,
  viewerRole,
  userSubscriptions
}: {
  data: Community;
  subs: string[][] | null | undefined;
  notificationData: IAccountNotification[] | null | undefined;
  username: string;
  /** The signed-in viewer's role in the community; null when signed out or not yet known */
  viewerRole: string | null;
  userSubscriptions?: string[][] | null;
}) => {
  // Determine subscription from user's subscriptions list (available immediately
  // after hydration) as a fallback when community context.subscribed is stale
  // due to SSR fetching with DEFAULT_OBSERVER instead of the logged-in user.
  const subscribedFromList = userSubscriptions?.some((sub) => sub[0] === data.name) ?? false;
  const [isSubscribed, setIsSubscribed] = useState(
    () => Boolean(data.context.subscribed) || subscribedFromList
  );
  const { user } = useUserClient();
  const postRestriction = getPostRestriction(data.type_id, viewerRole);
  const { t } = useTranslation('common_blog');
  const userRole = data.team.find((e) => e[0] === user.username);
  const adminRole = data.team.find((e) => e[0] === user.username && e[1] === 'admin');
  const userCanModerate = data.team.find((e) => e[0] === user.username);
  useEffect(() => {
    setIsSubscribed(Boolean(data.context.subscribed) || subscribedFromList);
  }, [data.context.subscribed, subscribedFromList]);
  return (
    <div className="flex w-full max-w-[240px] flex-col">
      <Card
        className={clsx('my-4 hidden h-fit w-auto flex-col px-4 text-primary dark:bg-background md:flex', {
          'animate-pulse': data._temporary
        })}
        data-testid="community-info-sidebar"
      >
        <CardHeader className="px-0 font-light">
          <CardTitle className="flex items-center gap-1">
            <span data-testid="community-sidebar-title">{data.title}</span>
            {data.is_nsfw ? <Badge variant="red">NSFW</Badge> : null}
          </CardTitle>
          <span className="text-sm" data-testid="short-community-description">
            {data.about}
          </span>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap justify-center gap-2 text-sm">
            <SubsListDialog
              community={username}
              title={data.title}
              subs={subs}
              moderateEnabled={Boolean(userCanModerate)}
            >
              <div className="flex flex-col items-center" data-testid="community-subscribers">
                {data.subscribers}
                <span className="text-center text-xs">{t('communities.buttons.subscribers')}</span>
              </div>
            </SubsListDialog>
            <div className="flex flex-col items-center" data-testid="community-pending-rewards">
              ${data.sum_pending}
              <span className="text-center text-xs">{t('communities.titles.pending_rewards')}</span>
            </div>
            <div className="flex flex-col items-center" data-testid="community-active-posters">
              {data.num_authors}
              <span className="text-center text-xs">{t('communities.titles.active_posters')}</span>
            </div>
          </div>
          <div className="my-4 flex flex-col gap-2">
            <SubscribeCommunity
              user={user}
              community={data.name}
              isSubscribed={isSubscribed}
              onIsSubscribed={(e) => setIsSubscribed(e)}
              communityTitle={data.title}
              temprary={data.context._temporary}
            />
            {postRestriction ? (
              <PostRestrictionNote restriction={postRestriction} />
            ) : (
              <NewPost name={data.name} />
            )}
          </div>
          <div data-testid="community-leadership" className="my-6 flex flex-col">
            <h6 className="my-1.5 font-semibold leading-none tracking-tight">
              {t('communities.titles.leadership')}
            </h6>
            <div className="flex items-center gap-1 self-end">
              {userRole ? (
                <BasePathLink href={`/roles/${username}`} className="text-sm text-destructive">
                  {t('communities.edit_roles')}
                </BasePathLink>
              ) : null}
              {adminRole ? (
                <>
                  <Separator orientation="vertical" className="h-6" />
                  <EditCommunityDialog data={data} />
                </>
              ) : null}
            </div>
            <ul className="mt-1.5 text-xs">
              {data.team.slice(1).map((member: string[]) => (
                <li key={member[0]} className="pt-0.5">
                  <BasePathLink href={`/@${member[0]}`} className="text-destructive hover:cursor-pointer">
                    @{member[0]}
                  </BasePathLink>{' '}
                  <span className="text-[10px] uppercase text-slate-500">
                    {communityRoleLabel(member[1], t)}
                  </span>{' '}
                  {member[2] && member[2] !== '' ? (
                    <Badge variant="outline" className="ml-0.5 border-destructive py-0">
                      {member[2]}
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="self-end text-sm">
              <ActivityLogDialog username={username} data={notificationData}>
                {t('communities.buttons.activity_log')}
              </ActivityLogDialog>
            </div>
          </div>
        </CardContent>
      </Card>
      <Card
        className={clsx('my-4 hidden h-fit w-auto flex-col px-4 text-primary dark:bg-background md:flex', {
          'animate-pulse': data._temporary
        })}
        data-testid="community-description-rules-sidebar"
      >
        <CardContent className="py-4">
          <div data-testid="community-description">
            <h6 className="my-1.5 font-semibold leading-none tracking-tight">
              {t('communities.titles.description')}
            </h6>

            <CommunityDescriptionBody description={data.description} />
          </div>

          {data.flag_text.trim() !== '' ? (
            <div data-testid="community-rules" className="my-6">
              <h6 className="my-1.5 font-semibold leading-none tracking-tight">
                {t('communities.titles.rules')}
              </h6>
              <div
                className="preview-rules prose-sm whitespace-normal wrap-break-word"
                data-testid="community-rules-content"
              >
                {ln2list(data.flag_text).map((x, i) => (
                  <p key={i + 1}>{`${i + 1}. ${x}`}</p>
                ))}
              </div>
            </div>
          ) : null}
          {data.lang ? (
            <div data-testid="community-language">
              <h6 className="my-1.5 font-semibold leading-none tracking-tight">
                {t('communities.titles.language')}
              </h6>
              <div className="preview-rules" data-testid="community-choosen-language">
                {data.lang}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
};

export default CommunityDescription;
