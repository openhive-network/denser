'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getLogger } from '@ui/lib/logging';
import { rememberPasskeyBinding } from '@smart-signer/lib/passkey/passkey-binding';
import { openSignerPopup, SignerError, type SignerPopup } from '@smart-signer/lib/passkey/signer-client';
import { liteAuthorityErrorKey } from './lite-authority-errors';
import { GRADUATION_ROLES, graduateLiteAccount, retryLiteLink, type GraduationStep } from './lite-graduation';
import { liteGraduationKey } from './lite-graduation-query';
import { graduationErrorKey } from './lite-graduation-state';
import { graduatedIdentity, withPasskeySigner } from './lite-identity-record';
import { useLiteGraduationAccess } from './use-lite-graduation';
import { useStoredLiteIdentityState } from './use-stored-lite-identity';
import { useLiteSignerChoice } from './use-lite-signer-choice';
import { LiteWalletUnlockError } from './lite-wallet-errors';
import { openLiteKeyStore } from './open-lite-key-store';

const logger = getLogger('app');

/**
 * Where the dialog is: picking the name (with the last attempt's error, if any), running a step,
 * done, or the account created but its link not confirmed (retrying, or with the retry's error).
 */
export type GraduationFlowState =
  | { phase: 'name'; error?: string }
  | { phase: 'running'; step: GraduationStep }
  | { phase: 'done'; account: string }
  | { phase: 'link_failed'; account: string; retrying: boolean; error?: string };

/**
 * A failure's message key: the signer's, Safe Storage's unlock step's, or the gateway's; null for a
 * cancelled signer popup or unlock step.
 */
function failureKey(error: unknown): string | null {
  if (error instanceof SignerError) return liteAuthorityErrorKey(error);
  if (error instanceof LiteWalletUnlockError) return error.cancelled ? null : 'lite_account.safe_storage.unlock_failed';
  return graduationErrorKey(error);
}

/**
 * The graduation dialog's flow for the browser's lite identity. `start` opens the signer popup (call
 * it from the click) and runs the graduation; once the account exists the stored identity records
 * it and the signer is remembered as the account's, so it can sign in in one click. `retryLink`
 * relays the link again. `pendingLink` starts on the retry, for an account created earlier. The
 * signer (`signerChoice`) is the identity's recorded one only while it is configured here; else the
 * only configured one, or the user's pick, which the identity then records.
 */
export function useLiteGraduationFlow(pendingLink?: string) {
  const queryClient = useQueryClient();
  const [identity, store] = useStoredLiteIdentityState();
  const { relay } = useLiteGraduationAccess(identity);
  const signerChoice = useLiteSignerChoice([identity?.signer]);
  const [state, setState] = useState<GraduationFlowState>(() =>
    pendingLink ? { phase: 'link_failed', account: pendingLink, retrying: false } : { phase: 'name' }
  );

  const refresh = () => {
    if (identity) void queryClient.invalidateQueries({ queryKey: liteGraduationKey(identity.name) });
  };

  const start = (account: string) => {
    const { signer } = signerChoice;
    if (!identity || !relay || !signer) return;
    let popup: SignerPopup;
    try {
      popup = openSignerPopup(signer);
    } catch (error) {
      setState({ phase: 'name', error: failureKey(error) ?? undefined });
      return;
    }
    const readKeys = async () => {
      const roles = [GRADUATION_ROLES.owner, GRADUATION_ROLES.active, GRADUATION_ROLES.posting, GRADUATION_ROLES.memo];
      return (await popup.call('getPublicKeys', { roles, account: 0 })).keys;
    };
    void openLiteKeyStore(identity, relay.chainId)
      .then((keys) =>
        graduateLiteAccount({
          identity,
          keys,
          account,
          readKeys,
          relay,
          onStep: (step) => {
            if (step !== 'keys') popup.close();
            setState({ phase: 'running', step });
          },
          onCreated: (created, newKeys) => {
            store(graduatedIdentity(withPasskeySigner(identity, popup.origin), created));
            rememberPasskeyBinding(created, { origin: popup.origin, publicKey: newKeys.posting });
          }
        })
      )
      .then(({ account: created, linked }) =>
        setState(linked ? { phase: 'done', account: created } : { phase: 'link_failed', account: created, retrying: false })
      )
      .catch((error: unknown) => {
        const key = failureKey(error);
        if (key) logger.error(error, 'Lite account graduation failed');
        setState({ phase: 'name', error: key ?? undefined });
      })
      .finally(() => {
        popup.close();
        refresh();
      });
  };

  const retryLink = (account: string) => {
    if (!identity || !relay) return;
    setState({ phase: 'link_failed', account, retrying: true });
    void openLiteKeyStore(identity, relay.chainId)
      .then((keys) => retryLiteLink({ identity, keys, account, relay }))
      .then((linked) =>
        setState(
          linked
            ? { phase: 'done', account }
            : { phase: 'link_failed', account, retrying: false, error: 'lite_account.graduation.link_not_shown' }
        )
      )
      .catch((error: unknown) => {
        logger.error(error, 'Lite account link retry failed');
        setState({ phase: 'link_failed', account, retrying: false, error: failureKey(error) ?? undefined });
      })
      .finally(refresh);
  };

  return { identity, signerChoice, state, start, retryLink };
}
