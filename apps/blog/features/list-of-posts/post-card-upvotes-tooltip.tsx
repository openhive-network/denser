import { Icons } from '@ui/components/icons';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@ui/components/tooltip';
import { useTranslation } from '@/blog/i18n/client';

const PostCardUpvotesTooltip = ({ votes }: { votes: number }) => {
  const { t } = useTranslation('common_blog');
  return (
    <div className="flex items-center">
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger className="flex items-center" data-testid="post-total-votes">
            <Icons.chevronUp className="h-4 w-4 sm:me-1" />
            {votes}
          </TooltipTrigger>
          <TooltipContent data-testid="post-card-votes-tooltip">
            <p>
              {votes === 0
                ? t('cards.post_card.no_votes')
                : t('cards.post_card.votes_count', { count: votes })}
            </p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
};

export default PostCardUpvotesTooltip;
