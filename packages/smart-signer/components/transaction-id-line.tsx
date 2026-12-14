'use client';

import type { MouseEvent, PointerEvent } from 'react';
import { Icons } from '@ui/components/icons';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';

// A toast takes a pointer drag on it for a swipe that dismisses it: not one that starts on the id
const keepPointerFromToast = (event: PointerEvent) => event.stopPropagation();

// A press selects the whole id without moving focus: a modal dialog open under the toast would take focus
// back from it and drop a selection made the usual way
const selectWholeId = (event: MouseEvent<HTMLElement>) => {
  event.preventDefault();
  window.getSelection()?.selectAllChildren(event.currentTarget);
};

/**
 * Names a transaction by its id, which a press selects whole for the user to copy (a toast otherwise makes
 * its text unselectable), followed by a link to it on `explorerDomain` when one is set; `testId` marks the id.
 */
export function TransactionIdLine({
  transactionId,
  explorerDomain,
  testId
}: {
  transactionId: string;
  explorerDomain?: string;
  testId: string;
}) {
  const { t } = useSharedTranslation(SMART_SIGNER_NAMESPACE, { useSuspense: false });
  return (
    <p className="break-all">
      {t('request_error.transaction_id')}{' '}
      <span
        className="select-all"
        data-testid={testId}
        onPointerDown={keepPointerFromToast}
        onMouseDown={selectWholeId}
      >
        {transactionId}
      </span>
      {explorerDomain ? (
        <a
          href={`${explorerDomain}/tx/${transactionId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-1 inline-block align-middle"
          aria-label={t('request_error.open_in_explorer')}
          title={t('request_error.open_in_explorer')}
          data-testid={`${testId}-explorer-link`}
        >
          <Icons.externalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      ) : null}
    </p>
  );
}
