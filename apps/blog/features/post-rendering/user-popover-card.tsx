import UserAvatar from '@/blog/features/post-rendering/user-avatar';
import { accountReputation } from '@hive/ui';
import { Popover, PopoverContent, PopoverTrigger } from '@ui/components/popover';
import PopoverCardData from './popover-card-data';
import { useTranslation } from '@/blog/i18n/client';
import { AlertTriangle } from 'lucide-react';
import LiteAccountCard from '../lite-account/lite-account-card';
import LiteDidBadge from '../lite-account/lite-did-badge';
import { authorDisplayName, isLiteDid } from '../lite-account/lite-did';
import compromisedAccounts from '@hive/ui/config/lists/compromised-accounts';

export interface UserPopoverCardProps {
  author: string;
  author_reputation: number;
  blacklist: string[];
  withImage?: boolean;
}

export function UserPopoverCard({
  author,
  author_reputation,
  blacklist,
  withImage = false
}: UserPopoverCardProps) {
  const { t } = useTranslation('common_blog');
  const isLite = isLiteDid(author);
  // Accounts on the compromised list get the same warning as blacklisted ones, with their own text.
  const warnings = compromisedAccounts.includes(author)
    ? [t('post_content.compromised_account'), ...(blacklist || [])]
    : blacklist;

  return (
    <Popover>
      <PopoverTrigger data-testid="author-name-link" asChild>
        <button className="flex items-center gap-1 hover:cursor-pointer">
          {withImage && <UserAvatar username={author} size="normal" />}
          <span className="font-semibold text-foreground hover:text-destructive" data-testid="author-name">
            {authorDisplayName(author)}
          </span>
          <span
            title={t('post_content.reputation_title')}
            className="text-muted-foreground"
            data-testid="author-reputation"
          >
            ({accountReputation(author_reputation)})
          </span>
          {isLite ? <LiteDidBadge /> : null}
          {warnings && warnings[0] ? (
            <span title={warnings[0]}>
              <AlertTriangle className="ml-1 h-4 w-4 text-destructive" />
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 border border-border bg-background p-0 shadow-lg" data-testid="user-popover-card-content">
        {isLite ? (
          <LiteAccountCard author={author} />
        ) : (
          <PopoverCardData author={author} blacklist={warnings} authorReputation={author_reputation} />
        )}
      </PopoverContent>
    </Popover>
  );
}
