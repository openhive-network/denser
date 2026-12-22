import { useEffect } from 'react';
import type { KeyType } from '@smart-signer/types/common';

/**
 * Dispatched on `window` with a `SignInAgainRequest` as `detail` when a message asks the user to
 * sign in again: the app's account menu, which owns the sign-in dialog, opens it.
 */
const SIGN_IN_AGAIN_REQUESTED_EVENT = 'sign-in-again-requested';

export interface SignInAgainRequest {
  username: string;
  keyType: KeyType;
}

function isSignInAgainRequest(detail: unknown): detail is SignInAgainRequest {
  return (
    typeof detail === 'object' &&
    detail !== null &&
    typeof Reflect.get(detail, 'username') === 'string' &&
    typeof Reflect.get(detail, 'keyType') === 'string'
  );
}

export function requestSignInAgain(request: SignInAgainRequest): void {
  window.dispatchEvent(new CustomEvent<SignInAgainRequest>(SIGN_IN_AGAIN_REQUESTED_EVENT, { detail: request }));
}

/** Calls `onRequest` with the key of each sign-in again requested for `username` */
export function useSignInAgainRequests(username: string, onRequest: (keyType: KeyType) => void): void {
  useEffect(() => {
    const onEvent = (event: Event) => {
      if (event instanceof CustomEvent && isSignInAgainRequest(event.detail) && event.detail.username === username) {
        onRequest(event.detail.keyType);
      }
    };
    window.addEventListener(SIGN_IN_AGAIN_REQUESTED_EVENT, onEvent);
    return () => window.removeEventListener(SIGN_IN_AGAIN_REQUESTED_EVENT, onEvent);
  }, [onRequest, username]);
}
