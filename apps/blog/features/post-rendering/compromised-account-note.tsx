'use client';

import { cn } from '@hive/ui/lib/utils';
import { useTranslation } from '@/blog/i18n/client';

/** Warning shown with the content and profile of an account on the compromised-accounts list. */
export default function CompromisedAccountNote({ className }: { className?: string }) {
  const { t } = useTranslation('common_blog');
  return (
    <div
      role="note"
      className={cn(
        'my-2 rounded-md border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive',
        className
      )}
      data-testid="compromised-account-note"
    >
      {t('global.compromised_account_note')}
    </div>
  );
}
