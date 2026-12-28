import { fetchJson, FetchError } from '@smart-signer/lib/fetch-json';
import { csrfHeaderName } from '@smart-signer/lib/csrf-protection';
import type { User } from '@smart-signer/types/common';
import type { PostSwitchSchema } from '@smart-signer/lib/auth/utils';
import type { SignOutAnswer } from '@smart-signer/lib/auth/chat-sign-out';
import { appApiPath } from '@ui/lib/app-api-path';

const HTTP_UNAUTHORIZED = 401;

/** Makes the server session act as an account it holds, or as no one for one signed in on the client only */
export async function switchAccountBackend(data: PostSwitchSchema): Promise<User> {
  return await fetchJson(appApiPath('/api/auth/switch'), {
    method: 'POST',
    headers: [
      ['content-type', 'application/json'],
      [csrfHeaderName, '1']
    ],
    body: JSON.stringify(data)
  });
}

/** Whether `error` is `switchAccountBackend` finding the account missing from the server session */
export function isSessionMissingAccount(error: unknown): boolean {
  return error instanceof FetchError && error.response.status === HTTP_UNAUTHORIZED;
}

/** Ends the server session, with every account it holds */
export async function signOutBackend(): Promise<SignOutAnswer> {
  return await fetchJson(appApiPath('/api/auth/logout'), {
    method: 'POST',
    headers: [
      ['content-type', 'application/json'],
      [csrfHeaderName, '1']
    ]
  });
}
