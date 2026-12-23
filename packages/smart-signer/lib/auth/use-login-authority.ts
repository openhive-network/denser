import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEY } from '@smart-signer/lib/query-keys';
import { LoginType, type User } from '@smart-signer/types/common';
import { getLoginAuthority, type LoginAuthority } from '@smart-signer/lib/auth/login-authority';
import { SAFE_STORAGE_KEYS_CHANGED_EVENT, getSafeStorageKeyTypes } from '@smart-signer/lib/signer/safe-storage-keys';
import { storedWifKeyTypes } from '@smart-signer/lib/signer/credential-storage';
import { tabWifKeyTypes } from '@smart-signer/lib/signer/tab-credentials';
import { subscribeSafeStorageGeneration } from '@hive/common-hiveio-packages/safe-storage-generation-subscription';
import { useSafeStorageLockState } from '@smart-signer/lib/auth/use-safe-storage-lock';
import {
  getRememberedSafeStorageKeyTypes,
  rememberSafeStorageKeyTypes
} from '@smart-signer/lib/auth/remembered-key-types';

export interface StoredKeyTypes {
  /** The key types the session's signer holds keys of; undefined until read, and for other signers */
  keyTypes: readonly string[] | undefined;
  /** True while a safe-storage or WIF session's key types are being read */
  isPending: boolean;
  /**
   * False while a safe-storage or WIF session's key types are unknown: being read, or left unread (see
   * `deferSafeStorage`) with none recorded on this device
   */
  isKnown: boolean;
}

export interface StoredKeyTypesOptions {
  /**
   * Leaves an hbauth session's key types unread until this page has started safe storage's online
   * client, by signing or unlocking: reading them starts it, and with it wax and its wasm, which a
   * page that only reads must not load (DR-005). Until then the key types this device last read count,
   * and only the session's own key when it read none.
   */
  deferSafeStorage?: boolean;
}

/** The key types this device last read from safe storage for an hbauth session of `username`, read after hydration */
function useRememberedSafeStorageKeyTypes(username: string | undefined): readonly string[] | undefined {
  const [remembered, setRemembered] = useState<readonly string[] | undefined>(undefined);
  useEffect(() => {
    setRemembered(username === undefined ? undefined : getRememberedSafeStorageKeyTypes(username));
  }, [username]);
  return remembered;
}

async function readStoredKeyTypes({ loginType, username, keyType }: User): Promise<readonly string[]> {
  if (loginType === LoginType.hbauth) return getSafeStorageKeyTypes(username);
  const keyTypes = [...tabWifKeyTypes(username, keyType), ...storedWifKeyTypes(window.localStorage, username, keyType)];
  return [...new Set(keyTypes)];
}

/**
 * The key types `user`'s session holds keys of, kept up to date: those in safe storage for an
 * hbauth session, recorded on the device as read (see `deferSafeStorage`); for a wif session, those
 * its key is remembered as in this tab or, by an earlier version, stored as in plaintext.
 */
export function useStoredKeyTypes(user: User, { deferSafeStorage = false }: StoredKeyTypesOptions = {}): StoredKeyTypes {
  const { isLoggedIn, loginType, username, keyType } = user;
  const queryClient = useQueryClient();
  const queryKey = [QUERY_KEY.safeStorageKeyTypes, loginType, username, keyType];
  // The page started the online client: the lock state is known (see SafeStorageLockState) or, before
  // its probe answers, this page read the keys already, which started it
  const safeStorageStarted =
    useSafeStorageLockState(user) !== 'unknown' || queryClient.getQueryData(queryKey) !== undefined;
  const readsSafeStorage = loginType === LoginType.hbauth && (!deferSafeStorage || safeStorageStarted);
  const readsStoredKeys = isLoggedIn && (loginType === LoginType.hbauth || loginType === LoginType.wif);
  const enabled = isLoggedIn && (readsSafeStorage || loginType === LoginType.wif);
  const query = useQuery({
    queryKey,
    queryFn: () => readStoredKeyTypes(user),
    enabled
  });
  const remembersSafeStorage = isLoggedIn && loginType === LoginType.hbauth;
  const remembered = useRememberedSafeStorageKeyTypes(remembersSafeStorage && deferSafeStorage ? username : undefined);

  useEffect(() => {
    if (remembersSafeStorage && query.data) rememberSafeStorageKeyTypes(username, query.data);
  }, [remembersSafeStorage, username, query.data]);

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => queryClient.invalidateQueries({ queryKey: [QUERY_KEY.safeStorageKeyTypes] });
    window.addEventListener(SAFE_STORAGE_KEYS_CHANGED_EVENT, refresh);
    // Another tab, of this app or another one on this origin, wrote a key to safe storage
    const unsubscribeOtherTabs = subscribeSafeStorageGeneration(refresh);
    return () => {
      window.removeEventListener(SAFE_STORAGE_KEYS_CHANGED_EVENT, refresh);
      unsubscribeOtherTabs();
    };
  }, [enabled, queryClient]);

  const keyTypes = query.data ?? remembered;
  return {
    keyTypes,
    isPending: enabled && query.isPending,
    isKnown: !readsStoredKeys || keyTypes !== undefined
  };
}

export interface LoginAuthorityState {
  authority: LoginAuthority;
  /** True while the keys the session added to safe storage or stored are being read: `authority` counts only its own key */
  isPending: boolean;
  /** False while those keys are unknown, read or not: `authority` counts only the session's own key */
  isKnown: boolean;
}

/** What the session of `user` can sign with, counting the keys it added to safe storage or stored. */
export function useLoginAuthority(user: User, options?: StoredKeyTypesOptions): LoginAuthorityState {
  const { keyTypes, isPending, isKnown } = useStoredKeyTypes(user, options);
  return { authority: getLoginAuthority(user, keyTypes), isPending, isKnown };
}
