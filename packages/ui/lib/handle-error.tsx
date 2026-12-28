'use client';

import { AssetPrecisionError } from '@hive/transaction/lib/asset-precision';
import { summarizeErrorForLog, transformError } from '@hive/transaction/lib/transform-error';
import { findMissingAuthority } from '@hive/transaction/lib/missing-authority';
import { findNotEnoughRc } from '@hive/transaction/lib/not-enough-rc';
import { SignedOutError } from '@hive/transaction/lib/signed-out';
import {
  findNodeNetworkFailure,
  findWaxRequestTimeout,
  TransactionNotConfirmedError
} from '@hive/transaction/lib/transaction-inclusion';
import { BroadcastFailedError } from '@hive/transaction/lib/broadcast-failure';
import { findTransactionExpirationRejection } from '@hive/transaction/lib/transaction-expired';
import { EarlierBroadcastPendingError } from '@hive/transaction/lib/unconfirmed-broadcasts';
import { AssetPrecisionMessage } from '@smart-signer/components/asset-precision-message';
import { KeychainErrorFallbackTitle } from '@smart-signer/components/keychain-error-fallback-title';
import { InsufficientBalanceTitle } from '@smart-signer/components/insufficient-balance-title';
import { ErrorToastTitle } from '@smart-signer/components/error-toast-title';
import { MissingAuthorityMessage } from '@smart-signer/components/missing-authority-message';
import { SafeStorageMissingMessage } from '@smart-signer/components/safe-storage-missing-message';
import { SignInChangedMessage } from '@smart-signer/components/sign-in-changed-message';
import { SignedOutMessage } from '@smart-signer/components/signed-out-message';
import { GoogleDriveSessionEndedMessage } from '@smart-signer/components/google-drive-session-ended-message';
import { SignInAgainToastAction } from '@smart-signer/components/sign-in-again-toast-action';
import { findGoogleDriveSessionEnded } from '@smart-signer/lib/signer/google-drive-session-ended';
import { SupersededKeyWriteMessage } from '@smart-signer/components/superseded-key-write-message';
import { findSupersededKeyWrite } from '@smart-signer/lib/superseded-key-write';
import { getUser } from '@smart-signer/lib/auth/user-localstore';
import { performDesyncLogout } from '@smart-signer/lib/auth/desync-logout';
import { NotEnoughRcMessage } from '@smart-signer/components/not-enough-rc-message';
import { RequestNetworkErrorMessage } from '@smart-signer/components/request-network-error-message';
import { RequestTimeoutMessage } from '@smart-signer/components/request-timeout-message';
import { TransactionNotConfirmedMessage } from '@smart-signer/components/transaction-not-confirmed-message';
import { TransactionExpiredMessage } from '@smart-signer/components/transaction-expired-message';
import { EarlierBroadcastPendingMessage } from '@smart-signer/components/earlier-broadcast-pending-message';
import { BroadcastFailedMessage } from '@smart-signer/components/broadcast-failed-message';
import { broadcastFailureReason } from '@ui/lib/broadcast-failure-reason';
import { WrongSafeStoragePasswordMessage } from '@smart-signer/components/wrong-safe-storage-password-message';
import { SafeStorageKeyNotAuthorizedMessage } from '@smart-signer/components/safe-storage-key-not-authorized-message';
import { AuthFailureMessage } from '@smart-signer/components/auth-failure-message';
import { findAuthFailureKey } from '@smart-signer/lib/auth-failure';
import {
  findSafeStorageKeyNotAuthorized,
  findWrongSafeStoragePassword
} from '@smart-signer/lib/wrong-safe-storage-password';
import { FetchTimeoutError } from '@smart-signer/lib/fetch-json';
import { HiveAuthError } from '@smart-signer/lib/hiveauth/hiveauth-error';
import { findChunkLoadError } from '@ui/lib/chunk-load-error';
import { bufferHandledError } from '@ui/lib/sentry-early-errors';
import { BrowserOfflineError } from '@hive/transaction/lib/connectivity';
import ErrorToastContent from '@ui/components/error-toast-content';
import { toast, Toast, UNTIL_DISMISSED } from '@ui/components/hooks/use-toast';
import env from "@beam-australia/react-env";
import { getLogger } from '@ui/lib/logging';
import { isUserCancelled } from '@ui/lib/user-cancelled';

const logger = getLogger('app');

/** Pattern for auth storage desync (IndexedDB cleared while session cookie remains) */
const AUTH_STORAGE_DESYNC_PATTERN = /Auth for user .+ not found|AuthStorageMissingError/i;

function isAuthStorageDesync(error: unknown): boolean {
  if (error && typeof error === 'object' && 'name' in error && error.name === 'AuthStorageMissingError') {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return AUTH_STORAGE_DESYNC_PATTERN.test(msg);
}

// A dynamic import() keeps the Sentry SDK out of the initial chunks of every page that can show an error toast.
// Before the deferred SDK load (instrumentation-client.ts) the error waits with the early errors.
function reportToSentry(error: unknown): void {
  if (bufferHandledError(error)) return;
  import('@sentry/nextjs')
    .then(({ captureException }) => captureException(error))
    .catch(importError => logger.error('Loading Sentry to report an error failed: %o', importError));
}

function errorToastTitle({
  errorTitle,
  errorTitleKey,
  keychainFallback,
  insufficientBalance
}: ReturnType<typeof transformError>) {
  if (keychainFallback) return <KeychainErrorFallbackTitle fallback={keychainFallback} />;
  if (insufficientBalance) return <InsufficientBalanceTitle reason={insufficientBalance} />;
  if (errorTitleKey) return <ErrorToastTitle titleKey={errorTitleKey} />;
  return errorTitle;
}

export function handleError<T>(error: unknown, ctx?: { method: string; params: T }, toastOptions?: Toast) {
  // User-cancelled operations (dismissed password dialog) — silently ignore
  if (isUserCancelled(error)) {
    logger.info('User cancelled operation in %s — no toast', ctx?.method);
    return;
  }

  // The HiveAuth dialog already says how its request ended, until the user closes it
  if (error instanceof HiveAuthError) {
    logger.info('HiveAuth request in %s ended: %s', ctx?.method, error.failure);
    return;
  }

  // Signed out or switched account, here or in another tab, before the operation was done: nothing was sent.
  // The stored user is read once, here, so a later sign-in does not change the message on screen
  if (error instanceof SignedOutError) {
    const isSignedIn = getUser().isLoggedIn;
    logger.info('The session of %s ended before it was done; a user is signed in now: %s', ctx?.method, isSignedIn);
    toast({
      description: isSignedIn ? <SignInChangedMessage /> : <SignedOutMessage />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // The Google Drive sign-in's server session ended and was not made again: nothing was signed or sent
  const googleDriveSessionEnded = findGoogleDriveSessionEnded(error);
  if (googleDriveSessionEnded) {
    logger.warn('Google Drive session of %s ended in %s — asking to sign in again', googleDriveSessionEnded.username, ctx?.method);
    toast({
      description: <GoogleDriveSessionEndedMessage />,
      action: (
        <SignInAgainToastAction username={googleDriveSessionEnded.username} keyType={googleDriveSessionEnded.keyType} />
      ),
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // An amount finer than its asset allows, refused before signing: the message is the user's to act on
  if (error instanceof AssetPrecisionError) {
    logger.info('Amount in %s has more than %d decimal places', ctx?.method, error.precision);
    toast({
      description: <AssetPrecisionMessage token={error.token} precision={error.precision} />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // Auth storage desync: IndexedDB cleared but session cookie remains.
  // Auto-logout and show friendly message instead of cryptic error.
  if (isAuthStorageDesync(error)) {
    logger.warn('Auth storage desync detected in %s — triggering auto-logout', ctx?.method);
    performDesyncLogout();
    toast({
      description: <SafeStorageMissingMessage />,
      variant: 'default',
      ...toastOptions
    });
    return;
  }

  // hb-auth refused the safe storage password entered to unlock the key: nothing was signed
  if (findWrongSafeStoragePassword(error)) {
    logger.warn('Wrong safe storage password entered in %s', ctx?.method);
    toast({
      description: <WrongSafeStoragePasswordMessage />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // The password unlocked the stored key, but the account's authority on chain no longer accepts it
  const keyNotAuthorized = findSafeStorageKeyNotAuthorized(error);
  if (keyNotAuthorized) {
    logger.warn('The %s key in safe storage lost its authority in %s', keyNotAuthorized.keyType, ctx?.method);
    toast({
      description: <SafeStorageKeyNotAuthorizedMessage keyType={keyNotAuthorized.keyType} />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // Another tab interrupted saving a key to safe storage: say which key to add again
  const supersededKeyWrite = findSupersededKeyWrite(error);
  if (supersededKeyWrite) {
    logger.error(error, 'Key write in %s was superseded by another app', ctx?.method);
    toast({
      description: <SupersededKeyWriteMessage {...supersededKeyWrite} />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // The node answered the broadcast with an error but may have taken it: its reason, and that it may still apply.
  // Only an unknown reason keeps the toast open: a well-known one is a refusal that leaves nothing to watch for
  if (error instanceof BroadcastFailedError) {
    const { reason, isWellKnownError } = broadcastFailureReason(error.cause, ctx);
    logger.warn('Broadcast of transaction %s in %s failed: %s', error.transactionId, ctx?.method, summarizeErrorForLog(error));
    if (!!env('SENTRY_DSN') && !isWellKnownError) reportToSentry(error);
    toast({
      description: (
        <BroadcastFailedMessage
          reason={reason}
          transactionId={error.transactionId}
          expiration={error.expiration}
          explorerDomain={env('EXPLORER_DOMAIN')}
        />
      ),
      variant: 'destructive',
      ...(isWellKnownError ? {} : { duration: UNTIL_DISMISSED }),
      ...toastOptions
    });
    return;
  }

  // Safe storage, the key's authority check or the signer refused signing for a well-known reason; an unknown one
  // keeps hb-auth's message for the generic toast below
  const authFailureKey = findAuthFailureKey(error);
  if (authFailureKey) {
    logger.warn('Signing in %s refused: %s', ctx?.method, summarizeErrorForLog(error));
    toast({
      description: <AuthFailureMessage messageKey={authFailureKey} />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // A broadcast signed with too weak a key: say which key it needs, keep the node's answer in the log only
  const missingAuthority = findMissingAuthority(error);
  if (missingAuthority) {
    logger.error('Broadcast in %s lacks %s authority: %s', ctx?.method, missingAuthority, summarizeErrorForLog(error));
    logger.debug(error, 'Broadcast in %s lacks %s authority', ctx?.method, missingAuthority);
    toast({
      description: <MissingAuthorityMessage role={missingAuthority} />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // The account is short of Resource Credits: say so with the node's amounts, keep its answer in the log only
  const notEnoughRc = findNotEnoughRc(error);
  if (notEnoughRc) {
    logger.error('Broadcast in %s rejected for lack of RC: %s', ctx?.method, summarizeErrorForLog(error));
    logger.debug(error, 'Broadcast in %s rejected for lack of RC', ctx?.method);
    toast({
      description: <NotEnoughRcMessage {...notEnoughRc} />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // The node rejected the expiration, signed only after it passed or set too far ahead: nothing was applied
  const expirationRejection = findTransactionExpirationRejection(error);
  if (expirationRejection) {
    logger.warn(
      'Transaction in %s rejected for its expiration (%s): %s',
      ctx?.method,
      expirationRejection,
      summarizeErrorForLog(error)
    );
    toast({
      description: <TransactionExpiredMessage rejection={expirationRejection} />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // The app's server did not answer in time: ask for a retry, keep where and how long it waited in the log
  if (error instanceof FetchTimeoutError) {
    logger.error(
      error,
      'Request in %s to %s timed out after %d ms (limit %d ms)',
      ctx?.method,
      error.url,
      error.elapsedMs,
      error.timeoutMs
    );
    toast({
      description: <RequestTimeoutMessage />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // The node took the transaction, no block was seen to include it yet: it may still apply, so no error
  if (error instanceof TransactionNotConfirmedError) {
    logger.warn('Transaction %s in %s not confirmed in time', error.transactionId, ctx?.method);
    toast({
      description: (
        <TransactionNotConfirmedMessage
          transactionId={error.transactionId}
          explorerDomain={env('EXPLORER_DOMAIN')}
          expiration={error.expiration}
        />
      ),
      variant: 'default',
      duration: UNTIL_DISMISSED,
      ...toastOptions
    });
    return;
  }

  // Nothing was sent: an identical transaction sent earlier may still apply, or has applied
  if (error instanceof EarlierBroadcastPendingError) {
    logger.warn('Resend in %s held back: transaction %s %s', ctx?.method, error.transactionId, error.state);
    toast({
      description: (
        <EarlierBroadcastPendingMessage
          transactionId={error.transactionId}
          state={error.state}
          expiration={error.expiration}
          explorerDomain={env('EXPLORER_DOMAIN')}
        />
      ),
      variant: 'default',
      duration: UNTIL_DISMISSED,
      ...toastOptions
    });
    return;
  }

  // A Hive node request timed out (a read made before sending, or the signer's unlock check): ask for a retry
  if (findWaxRequestTimeout(error)) {
    logger.error(error, 'Node request in %s timed out', ctx?.method);
    toast({
      description: <RequestTimeoutMessage />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // A Hive node request failed on the network before sending (or the signer's unlock check): ask for a retry
  if (findNodeNetworkFailure(error)) {
    logger.error(error, 'Node request in %s failed on the network', ctx?.method);
    toast({
      description: <RequestNetworkErrorMessage />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  // Code loaded on first use (the signing stack, the key's verification) could not be fetched, or the
  // browser is offline: nothing was sent, so ask for a retry once connected
  if (findChunkLoadError(error) || error instanceof BrowserOfflineError) {
    logger.error(error, 'Loading code for %s failed on the network', ctx?.method);
    toast({
      description: <RequestNetworkErrorMessage />,
      variant: 'destructive',
      ...toastOptions
    });
    return;
  }

  const transformed = transformError<T>(error, ctx);
  const { fullError, isWellKnownError } = transformed;

  if (!!env('SENTRY_DSN') && !isWellKnownError)
    reportToSentry(fullError);

  toast({
    description: (
      <ErrorToastContent
        errorTitle={errorToastTitle(transformed)}
        fullError={fullError}
        displayControls={!isWellKnownError}
      />
    ),
    variant: 'destructive',
    ...toastOptions
  });
}
