'use client';

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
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

type CopyOutcome = 'copied' | 'failed';

const COPY_OUTCOME_KEYS: Record<CopyOutcome, string> = {
  copied: 'request_error.transaction_id_copied',
  failed: 'request_error.transaction_id_copy_failed'
};

/** How long the copy button shows the outcome before it can announce the next one */
const COPY_OUTCOME_MS = 3_000;

// Without a secure context (plain http) the browser has no `navigator.clipboard`
const writeToClipboard = async (text: string): Promise<boolean> => {
  if (!navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    logger.warn('Writing transaction id %s to the clipboard failed: %o', text, error);
    return false;
  }
};

// Selects `element`'s text, left selected for the user to copy if the browser refuses to: `execCommand` is
// deprecated but the only way to copy where `navigator.clipboard` is missing
const copyBySelection = (element: HTMLElement): boolean => {
  window.getSelection()?.selectAllChildren(element);
  try {
    return document.execCommand('copy');
  } catch (error) {
    logger.warn('Copying the selected transaction id failed: %o', error);
    return false;
  }
};

/**
 * Names a transaction by its id, which a press selects whole for the user to copy (a toast otherwise makes
 * its text unselectable), followed by a button that copies it, reachable by keyboard, and a link to it on
 * `explorerDomain` when one is set; `testId` marks the id, and with a suffix the button and the link. Without
 * the clipboard API the button selects the id and copies the selection; it announces whether it copied.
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
  const idRef = useRef<HTMLSpanElement>(null);
  const [outcome, setOutcome] = useState<CopyOutcome | null>(null);
  useEffect(() => {
    if (!outcome) return;
    const timer = setTimeout(() => setOutcome(null), COPY_OUTCOME_MS);
    return () => clearTimeout(timer);
  }, [outcome]);
  const copyId = async () => {
    const copied =
      (await writeToClipboard(transactionId)) || (idRef.current !== null && copyBySelection(idRef.current));
    setOutcome(copied ? 'copied' : 'failed');
  };
  const CopyIcon = outcome === 'copied' ? Icons.copyDone : Icons.copy;
  return (
    <p className="break-all">
      {t('request_error.transaction_id')}{' '}
      <span
        ref={idRef}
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
      <span className="sr-only" role="status" aria-live="polite" data-testid={`${testId}-copy-status`}>
        {outcome ? t(COPY_OUTCOME_KEYS[outcome]) : null}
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
