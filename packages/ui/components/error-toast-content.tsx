import { cn } from '@ui/lib/utils';
import { Button } from './button';
import { ChevronDown, ClipboardCopy } from 'lucide-react';
import { ReactNode, useState } from 'react';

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
              data-testid="error-toast-content-trigger"
            >
              <ChevronDown
                className={cn({
                  'rotate-180': showMoreOpen
                })}
                size={ICON_SIZE}
              />
            </Button>
            <Button onClick={copyErrorToClipboard} variant="link" className="p-0 transition active:scale-125">
              <ClipboardCopy size={ICON_SIZE} />
            </Button>
          </div>
        )}
      </div>
      {displayControls && (
        <pre
          className={cn('max-h-[60vh] w-full overflow-y-auto px-4 text-wrap wrap-break-word md:max-h-[80vh]', {
            hidden: !showMoreOpen
          })}
          data-testid="error-toast-content-message"
        >
          {fullError}
        </pre>
      )}
    </div>
  );
};

export default ErrorToastContent;
