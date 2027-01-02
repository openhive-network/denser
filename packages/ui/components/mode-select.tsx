import { useState } from 'react';
import { SearchMode } from '@ui/hooks/use-search';
import { useTriggerTooltipSkippingFocusReturn } from '@ui/hooks/use-trigger-tooltip-skipping-focus-return';
import { Select, CustomSelectContent, CustomSelectItem, SelectTrigger, SelectValue } from './select';
import TooltipContainer from './tooltip-container';
import { Bot, Hash, Search, User, UserPen, type LucideIcon } from 'lucide-react';
import type { TFunction } from 'i18next';

const MODE_LABEL_KEYS: Record<SearchMode, string> = {
  classic: 'search_mode.mode.classic',
  ai: 'search_mode.mode.ai',
  account: 'search_mode.mode.account',
  userTopic: 'search_mode.mode.user_topic',
  tag: 'search_mode.mode.tag'
};

const MODE_DESCRIPTION_KEYS: Record<SearchMode, string> = {
  classic: 'search_mode.description.classic',
  ai: 'search_mode.description.ai',
  account: 'search_mode.description.account',
  userTopic: 'search_mode.description.user_topic',
  tag: 'search_mode.description.tag'
};

const AI_UNAVAILABLE_DESCRIPTION_KEY = 'search_mode.description.ai_unavailable';

const MODE_ICONS: Record<SearchMode, LucideIcon> = {
  classic: Search,
  ai: Bot,
  account: User,
  userTopic: UserPen,
  tag: Hash
};

const MODE_OPTIONS: { mode: SearchMode; testId: string }[] = [
  { mode: 'classic', testId: 'search-mode-classic' },
  { mode: 'ai', testId: 'search-mode-ai' },
  { mode: 'account', testId: 'search-mode-account' },
  { mode: 'userTopic', testId: 'search-mode-user-topic' },
  { mode: 'tag', testId: 'search-mode-tag' }
];

const ModeIcon = ({ mode }: { mode: SearchMode }) => {
  const Icon = MODE_ICONS[mode];
  return <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />;
};

const ModeSelect = ({
  handleMode,
  mode,
  aiAvailable,
  t
}: {
  handleMode: (value: SearchMode) => void;
  mode: SearchMode;
  aiAvailable: boolean;
  t: TFunction;
}) => {
  const [isListOpen, setIsListOpen] = useState(false);
  const { isTooltipOpen, onTooltipOpenChange, onMenuCloseAutoFocus } =
    useTriggerTooltipSkippingFocusReturn(isListOpen);
  const triggerLabel = t('search_mode.select_label', {
    ns: 'common_blog',
    mode: t(MODE_LABEL_KEYS[mode]),
    interpolation: { escapeValue: false }
  });

  return (
    <Select value={mode} onValueChange={handleMode} open={isListOpen} onOpenChange={setIsListOpen}>
      <TooltipContainer title={triggerLabel} open={isTooltipOpen} onOpenChange={onTooltipOpenChange}>
        {/* The tooltip repeats the accessible name, so it is not announced again as a description */}
        <SelectTrigger className="w-fit rounded-full" aria-label={triggerLabel} aria-describedby={undefined}>
          <SelectValue>
            <ModeIcon mode={mode} />
          </SelectValue>
        </SelectTrigger>
      </TooltipContainer>
      <CustomSelectContent
        className="max-h-(--radix-select-content-available-height) w-max max-w-[min(22rem,var(--radix-select-content-available-width))]"
        onCloseAutoFocus={onMenuCloseAutoFocus}
      >
        {MODE_OPTIONS.map(({ mode: optionMode, testId }) => {
          const isUnavailable = optionMode === 'ai' && !aiAvailable;
          return (
            <CustomSelectItem
              key={optionMode}
              value={optionMode}
              disabled={isUnavailable}
              icon={<ModeIcon mode={optionMode} />}
              description={t(isUnavailable ? AI_UNAVAILABLE_DESCRIPTION_KEY : MODE_DESCRIPTION_KEYS[optionMode])}
              data-testid={testId}
            >
              {t(MODE_LABEL_KEYS[optionMode])}
            </CustomSelectItem>
          );
        })}
      </CustomSelectContent>
    </Select>
  );
};
export default ModeSelect;
