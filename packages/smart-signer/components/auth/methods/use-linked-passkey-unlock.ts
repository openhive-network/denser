import { type FocusEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { OnlineClient } from '@hiveio/hb-auth';
import {
  PasskeyReplacedError,
  unlockWithPasskeyGivingPassword
} from '@smart-signer/lib/passkey-unlock/passkey-unlock';
import { PasskeyUnlockError, passkeyTroubleAccount } from '@smart-signer/lib/passkey-unlock/passkey-unlock-error';
import { KeyType } from '@smart-signer/types/common';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('app');

/**
 * How a sign-in's passkey unlock ended: the account it unlocked (the one asked for, or another
 * linked account whose passkey the user picked) and its password; the password form for `username`,
 * with `relink` where another passkey of the account answered and one password moves the record to
 * it, `wrongAccount` where the passkey picked is of an account not linked on this device, and
 * `trouble` where the request ended without a passkey picked, a cancel included, or the account's
 * passkey failed after its pick: the form then offers to turn the unlock off or set it up again; or
 * nothing, the prompt aborted for another account or the form closing.
 */
export type LinkedPasskeyOutcome =
  | { unlocked: true; username: string; password: string }
  | { unlocked: false; username: string; relink: boolean; wrongAccount: boolean; trouble: boolean }
  | null;

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

const failedWith = (error: unknown, reason: PasskeyUnlockError['reason']) =>
  error instanceof PasskeyUnlockError && error.reason === reason;

/**
 * The passkey request open on this page, whichever sign-in form asked it: the browser runs one at a
 * time and refuses another while one is open, so a form opened again must not leave the last one's
 */
let openRequest: AbortController | null = null;

/**
 * How long the account field stays unchanged before the passkey of the account it reads is asked:
 * typing a name passes through each of its prefixes, any of which may be a linked account, and a
 * pause on one, slower on a phone, is not the name settled on. Leaving the field asks at once.
 */
const ACCOUNT_SETTLE_MS = 1500;

/** Whether the user is on this page: a passkey sheet asked otherwise may open over another app */
const pageInView = () => document.visibilityState !== 'hidden' && document.hasFocus();

const pageHidden = () => document.visibilityState === 'hidden';

const pageShown = () => !pageHidden();

/**
 * Calls `onInView` once `isInView` holds, checked as the page gains focus or changes visibility:
 * by default once it is back in view, focused and shown; the function returned stops waiting
 */
function onceInView(onInView: () => void, isInView: () => boolean = pageInView): () => void {
  const onViewChange = () => {
    if (!isInView()) return;
    stop();
    onInView();
  };
  const stop = () => {
    window.removeEventListener('focus', onViewChange);
    document.removeEventListener('visibilitychange', onViewChange);
  };
  window.addEventListener('focus', onViewChange);
  document.addEventListener('visibilitychange', onViewChange);
  return stop;
}

/** Resolves true once `isInView` holds, false once `signal` aborts first */
function inView(signal: AbortSignal, isInView: () => boolean): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (isInView()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onAbort = () => {
      stopWaiting();
      resolve(false);
    };
    const stopWaiting = onceInView(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, isInView);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * What `request` gives, asked with a signal aborted when the page goes hidden: a passkey sheet open
 * stays over the home screen or the app the user went to otherwise. One the page is hidden for at
 * its start waits for the page to be back in view. An ask so aborted is no answer, and is asked again
 * as soon as the page is shown, focused or not: on Android Chrome the aborted ask's sheet stays in
 * Chrome's task and holds the page's focus until a new request replaces it. Only hiding aborts: the
 * sheet itself takes focus from the page. Null once `signal` aborts.
 */
async function askWhileShown<T>(signal: AbortSignal, request: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
  let waitFor: (() => boolean) | null = pageHidden() ? pageInView : null;
  for (;;) {
    if (waitFor && !(await inView(signal, waitFor))) return null;
    if (signal.aborted) return null;
    const attempt = new AbortController();
    const abort = () => attempt.abort();
    const onVisibilityChange = () => {
      if (pageHidden()) attempt.abort();
    };
    signal.addEventListener('abort', abort);
    document.addEventListener('visibilitychange', onVisibilityChange);
    try {
      return await request(attempt.signal);
    } catch (error) {
      if (signal.aborted) return null;
      if (!attempt.signal.aborted) throw error;
      logger.info('Passkey request aborted while the page is hidden, asking again once it is shown');
      waitFor = pageShown;
    } finally {
      signal.removeEventListener('abort', abort);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  }
}

/**
 * An ask waiting for the account field to settle, then, where the field settled while the page was
 * out of view, for the page to come back into view
 */
type SettlingAsk = { ask: () => void; timer: ReturnType<typeof setTimeout>; stopWaitingForView?: () => void };

/**
 * Marks a note on the account the field reads, as the passkey trouble link under it: focus moving
 * into one is the user acting on the account's last request, not settling the field
 */
export const ACCOUNT_FIELD_NOTE_ATTRIBUTE = 'data-account-field-note';

/**
 * Marks the account field with its own controls, as the button choosing a stored account: focus
 * moving among them stays in the field
 */
export const ACCOUNT_FIELD_ATTRIBUTE = 'data-account-field';

/** Marks the element around a sign-in form's fields where they are in more than one `form` */
export const SIGN_IN_FIELDS_ATTRIBUTE = 'data-sign-in-fields';

/**
 * The passkey unlock a safe-storage sign-in starts with, one prompt at a time: starting another,
 * for an account the user changed to, aborts the one open; closing the form aborts it and asks no
 * other. A cancel leaves the account's record in place. `failure` is why the last one failed, which a password sign-in of the account relinks.
 * An ask for an account typed in waits for the field to settle, or for the user to leave the field,
 * and for the page to be in view; any other change, prompt or closing drops it. A prompt open when
 * the page goes hidden is aborted, and asked again as soon as the page is shown.
 */
export function useLinkedPasskeyUnlock() {
  const pending = useRef<{ username: string; controller: AbortController } | null>(null);
  const failure = useRef<unknown>(null);
  const closed = useRef(false);
  const settling = useRef<SettlingAsk | null>(null);
  const [relinkUsername, setRelinkUsername] = useState<string | null>(null);

  useEffect(
    () => () => {
      dropSettling();
      pending.current?.controller.abort();
    },
    []
  );

  function dropSettling() {
    const waiting = settling.current;
    settling.current = null;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    waiting.stopWaitingForView?.();
  }

  /** Keeps `waiting` until the page is back in view, focused and shown, then asks it */
  function askOnceInView(waiting: SettlingAsk) {
    waiting.stopWaitingForView = onceInView(() => {
      if (settling.current === waiting) askSettledNow();
    });
  }

  /**
   * Calls `ask` once the account field has stayed unchanged for ACCOUNT_SETTLE_MS, or the user
   * settles it; a field settling while the page is out of view asks once the page is back in view
   */
  function askOnceSettled(ask: () => void) {
    dropSettling();
    if (closed.current) return;
    const waiting: SettlingAsk = {
      ask,
      timer: setTimeout(() => {
        if (pageInView()) askSettledNow();
        else askOnceInView(waiting);
      }, ACCOUNT_SETTLE_MS)
    };
    settling.current = waiting;
  }

  /**
   * Calls the ask waiting for the account field to settle at once: the user left the field or
   * confirmed it. Asks nothing where none waits, as for an account whose request already ended.
   */
  function askSettledNow() {
    const waiting = settling.current;
    if (!waiting) return;
    dropSettling();
    waiting.ask();
  }

  /**
   * Focus moving from the account field, or a control of its own, on to the rest of its form, Tab
   * or a tap on the password field, settles the field, as does a tap on the form's background: focus
   * then moves to no element or to a container of the form, as a dialog's content. Focus moving
   * within the field, leaving the page (another app, tab or window), moving to a control outside the
   * form, as the dialog's close button, or into a note on the account, waits as typing does: the
   * passkey sheet must not open over another app.
   */
  function onAccountFieldBlur(event: FocusEvent<HTMLInputElement | HTMLButtonElement>) {
    const next = event.relatedTarget;
    const form = event.currentTarget.closest(`[${SIGN_IN_FIELDS_ATTRIBUTE}]`) ?? event.currentTarget.form;
    if (!(next instanceof Element)) {
      if (next === null && event.currentTarget.ownerDocument.hasFocus()) askSettledNow();
      return;
    }
    if (next.closest(`[${ACCOUNT_FIELD_ATTRIBUTE}], [${ACCOUNT_FIELD_NOTE_ATTRIBUTE}]`)) return;
    if (form && (form.contains(next) || next.contains(form))) askSettledNow();
  }

  /**
   * Focus moving into a note on the account, from anywhere, drops the ask waiting for the field to
   * settle: the user acts on the account's last request, and asking would replace the note under focus
   */
  function onAccountNoteFocus() {
    dropSettling();
  }

  /** Enter in the account field settles it */
  function onAccountFieldKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) askSettledNow();
  }

  /**
   * Aborts the prompt open for an account other than `username`, and drops an ask waiting for the
   * field to settle; whether a prompt was open
   */
  function abortOtherThan(username: string): boolean {
    dropSettling();
    if (!pending.current || pending.current.username === username) return false;
    pending.current.controller.abort();
    pending.current = null;
    return true;
  }

  /** Aborts the prompt open, and asks none from then on: the form is closing */
  function close() {
    closed.current = true;
    dropSettling();
    pending.current?.controller.abort();
    pending.current = null;
  }

  async function unlock(
    client: OnlineClient,
    username: string,
    keyType: KeyType,
    accounts: readonly string[]
  ): Promise<LinkedPasskeyOutcome> {
    if (closed.current) return null;
    dropSettling();
    pending.current?.controller.abort();
    openRequest?.abort();
    const controller = new AbortController();
    const mine = { username, controller };
    pending.current = mine;
    openRequest = controller;
    failure.current = null;
    setRelinkUsername(null);
    // Minimal verification for the posting key, like the old WIF-in-session experience
    const userVerification = keyType === KeyType.posting ? 'discouraged' : 'required';
    try {
      const unlocked = await askWhileShown(controller.signal, (signal) =>
        unlockWithPasskeyGivingPassword(client, username, keyType, userVerification, { accounts, signal })
      );
      if (!unlocked) return null;
      return { unlocked: true, username: unlocked.username, password: unlocked.password };
    } catch (error) {
      if (controller.signal.aborted) return null;
      failure.current = error;
      logger.info('Passkey unlock of %s failed, asking for the password: %s', username, describe(error));
      const relink = error instanceof PasskeyReplacedError;
      if (relink) setRelinkUsername(error.username);
      const troubled = passkeyTroubleAccount(error, username);
      return {
        unlocked: false,
        username: relink ? error.username : (troubled ?? username),
        relink,
        wrongAccount: failedWith(error, 'wrong-account'),
        trouble: troubled !== undefined
      };
    } finally {
      if (pending.current === mine) pending.current = null;
      if (openRequest === controller) openRequest = null;
    }
  }

  return {
    unlock,
    abortOtherThan,
    askOnceSettled,
    onAccountFieldBlur,
    onAccountFieldKeyDown,
    onAccountNoteFocus,
    close,
    /** Whether the prompt open is `username`'s */
    isAsking: (username: string) => pending.current?.username === username,
    /** Why the last unlock failed: one that found another passkey keeps the password under it */
    failure: () => failure.current,
    /** The account whose next password sign-in moves its record to the passkey that answered */
    relinkUsername
  };
}
