'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getLogger } from '@ui/lib/logging';
import { rememberPasskeyBinding } from '@smart-signer/lib/passkey/passkey-binding';
import { openSignerPopup, SignerError, type SignerPopup } from '@smart-signer/lib/passkey/signer-client';
import { liteAuthorityErrorKey } from './lite-authority-errors';
import {
  GRADUATION_ROLES,
  graduateLiteAccount,
  graduationOwnerSigner,
  retryLiteLink
} from './lite-graduation';
import type { GraduationKeys } from '@hiveio/lite-account';
import { liteGraduationKey } from './lite-graduation-query';
import { graduationErrorKey, graduationFailureState, type GraduationFlowState } from './lite-graduation-state';
import { graduatedIdentity, withPasskeySigner, type StoredLiteIdentity } from './lite-identity-record';
import { useLiteGraduationAccess } from './use-lite-graduation';
import { useStoredLiteIdentityState } from './use-stored-lite-identity';
import { useLiteSignerChoice } from './use-lite-signer-choice';
import { LiteWalletUnlockError } from './lite-wallet-errors';
import { openLiteKeyStore } from './open-lite-key-store';

const logger = getLogger('app');

/**
 * A failure's message key: the signer's, Safe Storage's unlock step's, or the gateway's; null for a
 * cancelled signer popup or unlock step.
 */
function failureKey(error: unknown): string | null {
  if (error instanceof SignerError) return liteAuthorityErrorKey(error);
  if (error instanceof LiteWalletUnlockError) return error.cancelled ? null : 'lite_account.safe_storage.unlock_failed';
  return graduationErrorKey(error);
}

/** The state a failure leads to: its own (`graduationFailureState`), else the name step with its message. */
function failureState(error: unknown): GraduationFlowState {
  return graduationFailureState(error) ?? { phase: 'name', error: failureKey(error) ?? undefined };
}

/** The signer's public keys of the new account's four roles (account 0), asked in `popup`. */
const signerKeys = (popup: SignerPopup) => async () => {
  const roles = [GRADUATION_ROLES.owner, GRADUATION_ROLES.active, GRADUATION_ROLES.posting, GRADUATION_ROLES.memo];
  return (await popup.call('getPublicKeys', { roles, account: 0 })).keys;
};

/** The gateway refuses graduation on this deployment: what `start` shows instead of asking it. */
const GRADUATION_DISABLED = 'lite_account.graduation.errors.graduation_disabled';

/** The signer popup at `signer`, opened from the click; else the message key of why it did not open. */
function tryOpenPopup(signer: string): { popup: SignerPopup } | { error?: string } {
  try {
    return { popup: openSignerPopup(signer) };
  } catch (error) {
    return { error: failureKey(error) ?? undefined };
  }
}

/**
 * The graduation dialog's flow for the browser's lite identity. `start` opens the signer popup (call
 * it from the click) and runs the graduation: the signer gives the new account's keys and, for a
 * secured identity, its passkey root signs the link in the same popup (else the owner key this
 * browser holds does). Once the chain shows the account with those keys the stored identity records
 * it and the signer is remembered as the account's, so it can sign in in one click. `retryLink`
 * (also from a click: it opens the popup again) relays the link again, for an account created
 * earlier (`pendingLink` starts on it) or one the gateway names as already created. Against a
 * gateway that does not take the owner-signed link (`ownerSignedLink`) both say graduation is
 * switched off without asking it. The signer (`signerChoice`) is the identity's recorded one only
 * while it is configured here; else the only configured one, or the user's pick, which the identity
 * then records.
 */
export function useLiteGraduationFlow(pendingLink?: string) {
  const queryClient = useQueryClient();
  const [identity, store] = useStoredLiteIdentityState();
  const { relay, ownerSignedLink } = useLiteGraduationAccess(identity);
  const signerChoice = useLiteSignerChoice([identity?.signer]);
  const [state, setState] = useState<GraduationFlowState>(() =>
    pendingLink ? { phase: 'link_failed', account: pendingLink, retrying: false } : { phase: 'name' }
  );

  const refresh = () => {
    if (identity) void queryClient.invalidateQueries({ queryKey: liteGraduationKey(identity.name) });
  };

  const recordCreated = (graduating: StoredLiteIdentity, popup: SignerPopup) => (created: string, keys: GraduationKeys) => {
    store(graduatedIdentity(withPasskeySigner(graduating, popup.origin), created));
    rememberPasskeyBinding(created, { origin: popup.origin, publicKey: keys.posting });
  };

  const start = (account: string) => {
    const { signer } = signerChoice;
    if (!identity || !relay || !signer) return;
    if (!ownerSignedLink) {
      setState({ phase: 'name', error: GRADUATION_DISABLED });
      return;
    }
    const opened = tryOpenPopup(signer);
    if (!('popup' in opened)) {
      setState({ phase: 'name', error: opened.error });
      return;
    }
    const { popup } = opened;
    void graduateLiteAccount({
      identity,
      account,
      readKeys: signerKeys(popup),
      signOwner: graduationOwnerSigner(identity, relay, popup, () => openLiteKeyStore(identity, relay.chainId)),
      relay,
      onStep: (step) => {
        if (step !== 'keys') popup.close();
        setState({ phase: 'running', step });
      },
      onCreated: recordCreated(identity, popup)
    })
      .then(({ account: created, linked }) =>
        setState(linked ? { phase: 'done', account: created } : { phase: 'link_failed', account: created, retrying: false })
      )
      .catch((error: unknown) => {
        if (failureKey(error)) logger.error(error, 'Lite account graduation failed');
        setState(failureState(error));
      })
      .finally(() => {
        popup.close();
        refresh();
      });
  };

  const retryLink = (account: string) => {
    const { signer } = signerChoice;
    if (!identity || !relay || !signer) return;
    if (!ownerSignedLink) {
      setState({ phase: 'link_failed', account, retrying: false, error: GRADUATION_DISABLED });
      return;
    }
    const opened = tryOpenPopup(signer);
    if (!('popup' in opened)) {
      setState({ phase: 'link_failed', account, retrying: false, error: opened.error });
      return;
    }
    const { popup } = opened;
    setState({ phase: 'link_failed', account, retrying: true });
    void retryLiteLink({
      identity,
      account,
      readKeys: signerKeys(popup),
      signOwner: graduationOwnerSigner(identity, relay, popup, () => openLiteKeyStore(identity, relay.chainId)),
      relay,
      onSigned: () => popup.close(),
      onCreated: recordCreated(identity, popup)
    })
      .then((linked) =>
        setState(
          linked
            ? { phase: 'done', account }
            : { phase: 'link_failed', account, retrying: false, error: 'lite_account.graduation.link_not_shown' }
        )
      )
      .catch((error: unknown) => {
        const key = failureKey(error);
        if (key) logger.error(error, 'Lite account link retry failed');
        setState(graduationFailureState(error) ?? { phase: 'link_failed', account, retrying: false, error: key ?? undefined });
      })
      .finally(() => {
        popup.close();
        refresh();
      });
  };

  return { identity, signerChoice, state, start, retryLink };
}
