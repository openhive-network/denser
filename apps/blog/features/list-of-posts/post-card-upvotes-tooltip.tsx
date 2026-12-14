'use client';

import { PointerEvent, useRef, useState } from 'react';
import { Icons } from '@ui/components/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@hive/ui/components/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@ui/components/tooltip';
import { useTranslation } from '@/blog/i18n/client';
import VotersDetailsData from '@/blog/features/post-rendering/votes-details-data';
import type { CardEntry } from './lib/card-entry';

type PostCardUpvotesTooltipProps = {
  post: CardEntry;
  votes: number;
};

/**
 * The count tooltip only repeats the number on the card, so it opens for a mouse or keyboard only:
 * a tap focuses the trigger and would flash it, and while the voter list is open it would cover it.
 * Without votes the count is a plain tooltip trigger: there is no list to open, and a popover trigger
 * would latch its open state on a click and then keep the tooltip from opening.
 */
const PostCardUpvotesTooltip = ({ post, votes }: PostCardUpvotesTooltipProps) => {
  const { t } = useTranslation('common_blog');
  const [votersOpen, setVotersOpen] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const lastPointerType = useRef('mouse');

  const countLabel =
    votes === 0 ? t('cards.post_card.no_votes') : t('cards.post_card.votes_count', { count: votes });
  const hasVoters = votes > 0;

  const onPointerDown = (event: PointerEvent) => {
    lastPointerType.current = event.pointerType;
  };

  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') lastPointerType.current = 'mouse';
  };

  const onTooltipOpenChange = (next: boolean) => {
    setTooltipOpen(next && !votersOpen && lastPointerType.current !== 'touch');
  };

  const onVotersOpenChange = (next: boolean) => {
    if (next) setTooltipOpen(false);
    setVotersOpen(next);
  };

  const triggerProps = {
    className: 'flex items-center',
    'data-testid': 'post-total-votes',
    'aria-label': hasVoters ? t('post_content.footer.show_voters', { label: countLabel }) : countLabel,
    onPointerDown,
    onPointerEnter
  };
  const triggerContent = (
    <>
      <Icons.chevronUp className="h-4 w-4 sm:me-1" />
      {votes}
    </>
  );

  return (
    <div className="flex items-center">
      <Popover open={hasVoters && votersOpen} onOpenChange={onVotersOpenChange}>
        <TooltipProvider>
          <Tooltip open={tooltipOpen} onOpenChange={onTooltipOpenChange}>
            {hasVoters ? (
              <TooltipTrigger asChild>
                <PopoverTrigger {...triggerProps}>{triggerContent}</PopoverTrigger>
              </TooltipTrigger>
            ) : (
              <TooltipTrigger {...triggerProps}>{triggerContent}</TooltipTrigger>
            )}
            <TooltipContent data-testid="post-card-votes-tooltip">
              <p>{countLabel}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <PopoverContent className="flex w-auto flex-col" data-testid="post-card-voters">
          <VotersDetailsData post={post} />
        </PopoverContent>
      </Popover>
    </div>
  );
};

export default PostCardUpvotesTooltip;
