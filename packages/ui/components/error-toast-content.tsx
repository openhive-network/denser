import { cn } from '@ui/lib/utils';
import { Button } from './button';
import { ChevronDown, ClipboardCopy } from 'lucide-react';
import { ReactNode, useId, useState } from 'react';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';

interface ErrorToastContentProps {
  errorTitle: ReactNode;
  fullError: string;
  displayControls?: boolean;
  className?: string;
}

const ICON_SIZE = 16;

const ErrorToastContent: React.FC<ErrorToastContentProps> = ({
  errorTitle,
  fullError,
  displayControls = false,
  className
}) => {
  const [showMoreOpen, setShowMoreOpen] = useState(false);
  const detailsId = useId();
  const { t } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });

  const copyErrorToClipboard = () => {
    navigator.clipboard.writeText(fullError);
  };

  return (
    <div className={cn('text-white', className)} data-testid="error-toast-content">
      <div className="flex flex-row items-center justify-between gap-x-16">
        <h1 className="mr-6 font-semibold">{errorTitle}</h1>
        {displayControls && (
          <div className="top-0 flex flex-row gap-x-2">
            <Button
              onClick={() => setShowMoreOpen(!showMoreOpen)}
              variant="link"
              className="p-0"
              aria-expanded={showMoreOpen}
              aria-controls={detailsId}
              aria-label={
                showMoreOpen
                  ? t('error_toast.hide_details', { ns: 'smart-signer' })
                  : t('error_toast.show_details', { ns: 'smart-signer' })
              }
              data-testid="error-toast-content-trigger"
            >
              <ChevronDown
                className={cn({
                  'rotate-180': showMoreOpen
                })}
                size={ICON_SIZE}
                aria-hidden
              />
            </Button>
            <Button
              onClick={copyErrorToClipboard}
              variant="link"
              className="p-0 transition active:scale-125"
              aria-label={t('error_toast.copy_details', { ns: 'smart-signer' })}
            >
              <ClipboardCopy size={ICON_SIZE} aria-hidden />
            </Button>
          </div>
        )}
      </div>
      {displayControls && (
        // The hidden attribute, not a display class, keeps collapsed details out of Radix's toast announcement
        <pre
          id={detailsId}
          hidden={!showMoreOpen}
          className="max-h-[60vh] w-full overflow-y-auto px-4 text-wrap wrap-break-word md:max-h-[80vh]"
          data-testid="error-toast-content-message"
        >
          {fullError}
        </pre>
      )}
    </div>
  );
};

export default ErrorToastContent;
