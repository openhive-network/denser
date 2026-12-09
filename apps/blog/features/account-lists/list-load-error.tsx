'use client';

import { Button } from '@ui/components/button';
import { useTranslation } from '@/blog/i18n/client';

/** Read-error state of a follow-list page: the list or its owner's profile could not be read. */
const ListLoadError = ({ onRetry, isRetrying }: { onRetry: () => void; isRetrying: boolean }) => {
  const { t } = useTranslation('common_blog');
  // Called without the click event, which a query's refetch would read as its options
  const handleRetry = () => onRetry();

  return (
    <div
      className="mx-auto flex w-full max-w-lg flex-col items-center gap-2 p-8 text-center"
      role="alert"
      data-testid="user-list-error"
    >
      <span className="text-sm text-destructive">{t('user_profile.lists.list.load_failed')}</span>
      <Button variant="outlineRed" disabled={isRetrying} onClick={handleRetry} data-testid="user-list-retry">
        {isRetrying ? t('global.loading') : t('user_profile.load_more_retry')}
      </Button>
    </div>
  );
};

export default ListLoadError;
