import { Button } from '@ui/components';
import { useTranslation } from '@/wallet/i18n/client';

/** Read-error state of the balances page: one of the reads it needs to render failed. */
const BalancesError = ({ onRetry, isRetrying }: { onRetry: () => void; isRetrying: boolean }) => {
  const { t } = useTranslation('common_wallet');
  // Called without the click event, which a query's refetch would read as its options
  const handleRetry = () => onRetry();

  return (
    <div
      className="flex w-full flex-col items-center gap-2 py-8 text-center"
      role="alert"
      data-testid="wallet-balances-error"
    >
      <span className="text-sm text-destructive">{t('transfers_page.balances_unavailable')}</span>
      <Button variant="outlineRed" disabled={isRetrying} onClick={handleRetry} data-testid="wallet-balances-retry">
        {isRetrying ? t('global.loading') : t('global.retry')}
      </Button>
    </div>
  );
};

export default BalancesError;
