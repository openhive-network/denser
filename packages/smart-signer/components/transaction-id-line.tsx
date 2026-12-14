'use client';

import { useState, type MouseEvent, type PointerEvent } from 'react';
import { Icons } from '@ui/components/icons';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { getLogger } from '@ui/lib/logging';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';

const logger = getLogger('app');

// A toast takes a pointer drag on it for a swipe that dismisses it: not one that starts on the id
const keepPointerFromToast = (event: PointerEvent) => event.stopPropagation();

// A press selects the whole id without moving focus: a modal dialog open under the toast would take focus
// back from it and drop a selection made the usual way
const selectWholeId = (event: MouseEvent<HTMLElement>) => {
  event.preventDefault();
  window.getSelection()?.selectAllChildren(event.currentTarget);
};

// A press on the copy button leaves focus where it is, for the same reason
const keepFocus = (event: MouseEvent) => event.preventDefault();

/**
 * Names a transaction by its id, which a press selects whole for the user to copy (a toast otherwise makes
 * its text unselectable), followed by a button that copies it, reachable by keyboard, and a link to it on
 * `explorerDomain` when one is set; `testId` marks the id, and with a suffix the button and the link.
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
  const [copied, setCopied] = useState(false);
  const copyId = () => {
    navigator.clipboard
      .writeText(transactionId)
      .then(() => setCopied(true))
      .catch((error: unknown) => logger.warn('Copying transaction id %s failed: %o', transactionId, error));
  };
  const CopyIcon = copied ? Icons.copyDone : Icons.copy;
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
      <button
        type="button"
        className="ml-1 inline-block rounded-sm align-middle focus-visible:outline-2 focus-visible:outline-current"
        aria-label={t('request_error.copy_transaction_id')}
        title={t('request_error.copy_transaction_id')}
        data-testid={`${testId}-copy`}
        onPointerDown={keepPointerFromToast}
        onMouseDown={keepFocus}
        onClick={copyId}
      >
        <CopyIcon className="h-4 w-4" aria-hidden="true" />
      </button>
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
